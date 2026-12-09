"""
Workout notes for Garmin imports.

The user types what they did, any way they like ("squats 4 sets of 10, leg
press 3x10, then walking lunges up and down the track 3 times"). When that
day's watch activity is opened as a set log, an AI model lines the notes up
with the sets the watch recorded, before the user sees them:

  - sets get the exercise names from the notes (the watch's guesses are often wrong)
  - a real set the watch only caught for a few seconds is kept, not left out
  - sets the user forgot to record are added
  - stray sets (recorded during a rest) are left out

The model only proposes a plan; apply() checks it and makes the edits, so a bad
answer can't invent or lose watch data. Everything stays editable afterwards.

Firestore: users/{uid}/garmin_notes/{YYYY-MM-DD}
    { date, text, updated_at, matches: { <hash of activity + text>: plan } }
"""

import asyncio
import hashlib
import json
import logging
import re
from datetime import datetime, timedelta, timezone
from typing import Any, Callable, Dict, List, Optional

from .. import llm
from ..ai_rate_limiter import ai_rate_limiter
from . import import_service as imp
from . import matching
from .exercise_mapper import normalize

logger = logging.getLogger(__name__)

MAX_NOTE_CHARS = 2000
MAX_EXERCISES = 30
MAX_ADDED_SETS = 10          # per exercise
MAX_CACHED_MATCHES = 5
PLAN_VERSION = "2"           # bump when the prompt or plan format changes: old cached plans are ignored
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")

SYSTEM_PROMPT = """You line up a person's own notes about a gym workout with the sets their Garmin watch recorded.

You get:
- NOTES: what they did, in their own words, in any format. May or may not give sets, reps or weights.
- WATCH SETS: every set the watch recorded, in time order, one per line:
  id | start time | watch's exercise guess | reps | weight | work seconds | rest seconds after | flag
- KNOWN EXERCISE NAMES: names this person already uses in the app.
- EXERCISE DATABASE NAMES: exercises in the app's database that share a word with the notes.

What to trust:
- The notes are the truth about WHICH exercises were done and in what order.
- The watch is the truth about timing. Its exercise guesses are often wrong and its rep counts are approximate.
- The person presses a button on the watch to start and end each set, and sometimes forgets. So:
  - a set may be missing from the watch entirely;
  - a real set may show as only a few seconds with 0 reps (they did the set while the watch was still
    in "rest", then pressed the button briefly to capture it). Flag "short" marks these. Count it as a real set
    when the notes call for a set there;
  - a stray short set that the notes do not call for is an accident;
  - one very long set may be two sets with the rest between them.

Your job: decide which watch sets belong to which exercise in the notes.
- Go through the notes in order. Sets of one exercise are normally next to each other in time, and exercises
  follow the order of the notes (unless the notes describe a superset or circuit, where sets alternate).
- Use the set counts in the notes, the rest gaps, weight changes and the watch's guesses as evidence.
- Each watch set id goes to at most one exercise.
- If the watch has fewer sets than the notes say, assign the ones that exist. Do not invent ids.
- If the watch has more real-looking sets for an exercise than the notes say, assign them all.
- Put a set id in "ignore_set_ids" only when it looks like an accident (flag "short", or a stray set the notes
  do not account for in the middle of a rest). Never ignore a set you assigned.
- Leave a set out of both lists when it looks real but the notes do not mention it.
- Skip things in the notes that are not sets (a run, a warm-up on a cardio machine, stretching).

Exercise names: if a note clearly means one of the KNOWN EXERCISE NAMES, use that name exactly. If not, and it
clearly means one of the EXERCISE DATABASE NAMES, use that name exactly. Otherwise write what the person wrote
as a short Title Case name ("leg curl machine" -> "Leg Curl Machine"); the app will offer to add it as a new
exercise. Do not pick a name that is more specific than the notes: "squats" is not "Barbell Front Squat". Only
choose a more specific name when it is the one obvious match (the only squat in the lists, or the same words
plus the equipment the notes mention).

Respond with ONLY this JSON:
{
  "exercises": [
    {
      "name": "exercise name",
      "sets": number of sets the notes state, or null if not stated ("3 times" counts as 3 sets),
      "reps": reps per set the notes state as one number, or null,
      "weight": weight the notes state as a number in the person's unit, or null,
      "set_ids": ["s0", "s1"]
    }
  ],
  "ignore_set_ids": ["s5"]
}
List every exercise from the notes in the order done, even one with no watch sets (empty set_ids)."""

# Swapped out in tests. Takes (system prompt, user message), returns the model's JSON text.
_generate: Optional[Callable[[str, str], str]] = None


class NotesError(Exception):
    pass


# ── storage ──────────────────────────────────────────────────────────────────

def _col(user_id: str):
    return imp._user(user_id).collection("garmin_notes")


def check_date(date: str) -> str:
    if not DATE_RE.match(date or ""):
        raise imp.GarminImportError("Give the date as YYYY-MM-DD.")
    try:
        datetime.strptime(date, "%Y-%m-%d")
    except ValueError:
        raise imp.GarminImportError("That isn't a real date.")
    return date


def _public(data: Dict[str, Any]) -> Dict[str, Any]:
    return {"date": data.get("date"), "text": data.get("text") or "", "updated_at": data.get("updated_at")}


async def save_note(user_id: str, date: str, text: str) -> Optional[Dict[str, Any]]:
    """Save (or, with empty text, delete) the notes for a day."""
    ref = _col(user_id).document(check_date(date))
    text = (text or "").strip()[:MAX_NOTE_CHARS]
    if not text:
        ref.delete()
        return None
    snap = ref.get()
    old = snap.to_dict() if snap.exists else {}
    data = {"date": date, "text": text, "updated_at": datetime.now(timezone.utc),
            "matches": (old.get("matches") or {}) if old.get("text") == text else {}}
    ref.set(data)
    return _public(data)


async def list_notes(user_id: str, limit: int = 60) -> List[Dict[str, Any]]:
    notes = [_public(d.to_dict() or {}) for d in _col(user_id).stream()]
    notes = [n for n in notes if n["date"] and n["text"]]
    notes.sort(key=lambda n: n["date"], reverse=True)
    return notes[:limit]


def local_date(when: datetime, tz_offset_minutes: Optional[int]) -> str:
    """Calendar date of a moment where the user is. tz_offset_minutes is JavaScript's
    Date.getTimezoneOffset(): minutes to add to local time to get UTC."""
    when = matching.to_utc(when) or datetime.now(timezone.utc)
    offset = tz_offset_minutes if tz_offset_minutes is not None and abs(tz_offset_minutes) <= 14 * 60 else 0
    return (when - timedelta(minutes=offset)).strftime("%Y-%m-%d")


def is_available() -> bool:
    return _generate is not None or llm.is_available()


# ── the model ────────────────────────────────────────────────────────────────

def _clock(iso: Optional[str]) -> str:
    when = matching.to_utc(iso)
    return when.strftime("%H:%M:%S") if when else "-"


def _message(text: str, sets: List[Dict[str, Any]], known: List[str], unit: str,
             db_names: Optional[List[str]] = None) -> str:
    lines = []
    for it in sets:
        weight = f"{matching.format_weight(it['weight'])} {unit}" if it.get("weight") is not None else "-"
        secs = lambda v: str(round(v)) if v is not None else "-"   # noqa: E731
        lines.append(" | ".join([
            it["id"], _clock(it.get("started_at")), it.get("garmin_label") or "Unknown",
            str(it["reps"]) if it.get("reps") else "0", weight, secs(it.get("duration_s")),
            secs(it.get("rest_s")), "short" if it.get("accidental") else ""]).rstrip(" |"))
    return (f"NOTES:\n{text}\n\nWATCH SETS (weights in {unit}):\n" + "\n".join(lines)
            + "\n\nKNOWN EXERCISE NAMES:\n" + json.dumps(known[:200])
            + "\n\nEXERCISE DATABASE NAMES:\n" + json.dumps(db_names or []))


async def make_plan(text: str, sets: List[Dict[str, Any]], known: List[str], unit: str,
                    db_names: Optional[List[str]] = None) -> Dict[str, Any]:
    """Ask the model how the notes line up with the watch sets. Raises NotesError."""
    generate = _generate or (lambda system, message: llm.generate(system, message, max_tokens=8192, temperature=0.1))
    try:
        raw = await asyncio.to_thread(generate, SYSTEM_PROMPT, _message(text, sets, known, unit, db_names))
        plan = json.loads((raw or "").strip())
    except Exception as e:   # noqa: BLE001 - the import must still open without the model
        logger.warning(f"Garmin notes: model call failed: {e}")
        raise NotesError(str(e))
    if not isinstance(plan, dict) or not isinstance(plan.get("exercises"), list):
        raise NotesError("unexpected answer")
    return plan


# ── applying a plan ──────────────────────────────────────────────────────────

def _count(value: Any, most: int) -> Optional[int]:
    try:
        n = int(float(value))
    except (TypeError, ValueError):
        return None
    return n if 0 < n <= most else None


def _amount(value: Any) -> Optional[float]:
    try:
        n = float(value)
    except (TypeError, ValueError):
        return None
    return round(n * 2) / 2 if 0 < n <= 2000 else None


def apply(items: List[Dict[str, Any]], plan: Dict[str, Any], known: List[str], db: Any = None) -> Dict[str, Any]:
    """Edit the set log in place the way the plan says. Returns a summary for the user.

    Only makes changes that are safe whatever the model answered: unknown or
    repeated set ids are dropped, names and numbers are bounded, and no watch
    set is ever removed (left-out sets stay in the list, switched off).
    """
    by_id = {it["id"]: it for it in items if it.get("type") == "set"}
    known_by_key = {normalize(n): n for n in reversed(known) if n}
    used: set = set()
    summary = {"exercises": 0, "matched": 0, "added": 0, "left_out": 0, "not_recorded": []}
    anchor = None     # the last item of the previous exercise: where sets the watch missed go

    for e, ex in enumerate(plan.get("exercises") or []):
        if e >= MAX_EXERCISES or not isinstance(ex, dict):
            continue
        name = re.sub(r"\s+", " ", str(ex.get("name") or "")).strip()[:100]
        if not name:
            continue
        # Spelled the way the person already uses it, else the way the exercise database has it.
        name = (known_by_key.get(normalize(name)) or (db.find(name) if db else None)
                or (name.title() if name.islower() else name))
        reps, weight = _count(ex.get("reps"), 999), _amount(ex.get("weight"))
        wanted = _count(ex.get("sets"), 50)
        ids = []
        for sid in ex.get("set_ids") or []:
            if isinstance(sid, str) and sid in by_id and sid not in used:
                used.add(sid)
                ids.append(sid)
        mine = sorted((by_id[sid] for sid in ids), key=items.index)
        for it in mine:
            it.update({"exercise_name": name, "name_source": "notes", "included": True})
            if not it.get("reps") and reps:
                it["reps"] = reps
                it["from_notes"] = True
            if it.get("weight") is None and weight:
                it.update({"weight": weight, "bodyweight": False, "from_notes": True})
        if mine:
            anchor = mine[-1]

        missing = min(MAX_ADDED_SETS, (wanted or 0) - len(mine)) if wanted else 0
        if not mine and missing <= 0:
            continue    # in the notes with no set count, and nothing on the watch: nothing to show
        like = mine[-1] if mine else {}
        for n in range(max(0, missing)):
            new = {"id": f"note-{e}-{n}", "type": "set", "started_at": None, "garmin_key": None,
                   "garmin_label": None, "exercise_name": name, "name_source": "notes",
                   "reps": reps or like.get("reps"), "weight": weight or like.get("weight"), "weight_kg": None,
                   "bodyweight": bool(like.get("bodyweight")) and not weight, "duration_s": None, "rest_s": None,
                   "avg_heart_rate": None, "max_heart_rate": None, "accidental": False, "included": True,
                   "added": True, "from_notes": True}
            at = items.index(anchor) + 1 if anchor is not None else next(
                (i for i, it in enumerate(items) if it.get("type") == "set"), len(items))
            items.insert(at, new)
            anchor = new
            summary["added"] += 1
        summary["exercises"] += 1
        summary["matched"] += len(mine)
        if not mine:
            summary["not_recorded"].append(name)

    for sid in plan.get("ignore_set_ids") or []:
        if isinstance(sid, str) and sid in by_id and sid not in used:
            used.add(sid)
            it = by_id[sid]
            if it.get("included"):
                summary["left_out"] += 1
            it.update({"included": False, "note_flag": "extra"})
    return summary


# ── matching a set log ───────────────────────────────────────────────────────

def _cache_key(external_id: str, text: str, sets: List[Dict[str, Any]]) -> str:
    return hashlib.sha1(f"{PLAN_VERSION}|{external_id}|{len(sets)}|{text}".encode()).hexdigest()[:16]


async def match(user_id: str, external_id: str, started_at: datetime, items: List[Dict[str, Any]],
                known: List[str], unit: str, tz_offset_minutes: Optional[int] = None,
                text: Optional[str] = None, db: Any = None) -> Dict[str, Any]:
    """Line the day's notes up with a set log (edits `items` in place).

    `text` given: use it, and keep it as that day's notes. Otherwise use the
    saved notes for the activity's date. Never raises: without notes, a model
    or a usable answer the watch data is simply shown as recorded.
    Returns {date, text, status, message, summary} for the editor.
    """
    date = local_date(started_at, tz_offset_minutes)
    ref = _col(user_id).document(date)
    if text is not None:
        await save_note(user_id, date, text)
    snap = ref.get()
    note = snap.to_dict() if snap.exists else {}
    note_text = (note.get("text") or "").strip()
    info: Dict[str, Any] = {"date": date, "text": note_text, "status": "none", "message": "", "summary": None}
    if not note_text:
        return info

    sets = [it for it in items if it.get("type") == "set"]
    key = _cache_key(external_id, note_text, sets)
    cached = note.get("matches") or {}
    plan = cached.get(key)
    fresh = plan is None
    if fresh:
        if not is_available():
            return {**info, "status": "unavailable",
                    "message": "Matching notes to the watch isn't set up on this server yet."}
        allowed, _ = ai_rate_limiter.check_limit(user_id, is_authenticated=True)
        if not allowed:
            return {**info, "status": "error",
                    "message": "You've reached today's limit for AI matching. The watch data is shown as recorded."}
        try:
            plan = await make_plan(note_text, sets, known, unit, db.shortlist(note_text) if db else None)
        except NotesError:
            return {**info, "status": "error",
                    "message": "Couldn't match your notes this time. The watch data is shown as recorded."}
        ai_rate_limiter.record_request(user_id)

    summary = apply(items, plan, known, db)
    if not summary["exercises"]:
        return {**info, "status": "error", "summary": summary,
                "message": "Couldn't find any exercises in your notes. The watch data is shown as recorded."}
    if fresh and len(json.dumps(plan)) <= 20000:      # remembered, so reopening doesn't ask the model again
        recent = dict(list(cached.items())[-(MAX_CACHED_MATCHES - 1):])
        recent[key] = plan
        ref.update({"matches": recent})
    return {**info, "status": "matched", "summary": summary}
