"""
The exercise database, as the Garmin set log needs it.

Every exercise name in a set log is checked against the exercise database (the
app's global exercises plus the user's own custom exercises):

  - a name that is in the database is spelled the database's way
  - a name that isn't is called out in the editor, with the closest database
    exercises offered instead; if the user keeps it, it is added to their
    custom exercises when the session is logged

Notes matching (notes.py) also gets a shortlist of database names that look
relevant to the notes, so the model can pick an existing exercise.
"""

import logging
import time
from typing import Any, Callable, Dict, List, Optional, Sequence

from .exercise_mapper import normalize

logger = logging.getLogger(__name__)

GLOBAL_TTL_SECONDS = 3600
PAGE_SIZE = 1000
MAX_PAGES = 20
MAX_SUGGESTIONS = 6
SHORTLIST_SIZE = 150
# Words too common in notes to say anything about which exercise is meant.
FILLER = frozenset("a an and at the then it was did do with of on in to up down for my i went sets set reps rep times "
                   "time x lbs lb kg each per side machine".split())

_global: Dict[str, Any] = {"at": 0.0, "names": []}

# Swapped out in tests: (user_id) -> every exercise name in the database for that user;
# (user_id, name) -> True when a custom exercise was created.
_load: Optional[Callable[[str], List[str]]] = None
_create: Optional[Callable[[str, str], bool]] = None


def words(name: str) -> frozenset:
    """Words of a name with plurals folded ("Push Ups" = "Push Up", but "Press" stays)."""
    return frozenset(w[:-1] if len(w) > 2 and w.endswith("s") and not w.endswith("ss") else w
                     for w in normalize(name).split())


# ── reading the database ─────────────────────────────────────────────────────

def _service():
    from ..exercise_service import exercise_service
    return exercise_service if exercise_service.is_available() else None


def _global_names(service) -> List[str]:
    if _global["names"] and time.time() - _global["at"] < GLOBAL_TTL_SECONDS:
        return _global["names"]
    names: List[str] = []
    for page in range(1, MAX_PAGES + 1):
        batch = service.get_all_exercises(limit=PAGE_SIZE, page=page).exercises
        names.extend(e.name for e in batch if e.name)
        if len(batch) < PAGE_SIZE:
            break
    if names:
        _global.update(at=time.time(), names=names)
    return names


def load_names(user_id: str) -> List[str]:
    """Every exercise name in the database for this user: their custom exercises first, then the
    global ones. Empty when the database can't be read (then nothing is called out as new)."""
    if _load is not None:
        return _load(user_id)
    try:
        service = _service()
        if not service:
            return []
        custom = [e.name for e in service.get_user_custom_exercises(user_id, limit=1000) if e.name]
        return custom + _global_names(service)
    except Exception as e:   # noqa: BLE001 - the set log must still open
        logger.warning(f"Garmin: couldn't read the exercise database: {e}")
        return []


# ── matching names ───────────────────────────────────────────────────────────

class Index:
    """The database's names, ready for lookups."""

    def __init__(self, names: Sequence[str]):
        self.names = list(names)
        self.available = bool(self.names)
        self._exact: Dict[str, str] = {}
        self._by_words: Dict[frozenset, str] = {}
        self._words = []
        for n in self.names:
            w = words(n)
            self._exact.setdefault(normalize(n), n)
            if w:
                self._by_words.setdefault(w, n)
            self._words.append((n, w))

    def find(self, name: str) -> Optional[str]:
        """The database's spelling of this exact exercise ("leg press" -> "Leg Press",
        "push ups" -> "Push Up"), or None when it isn't in the database."""
        return self._exact.get(normalize(name)) or self._by_words.get(words(name))

    def suggest(self, query: str, limit: int = MAX_SUGGESTIONS) -> List[str]:
        """Database exercises closest to a name (or to what's typed so far), best first."""
        q = [w for w in words(query) if w]
        if not q:
            return []
        scored = []
        for name, w in self._words:
            hit = sum(1 for x in q if x in w or (len(x) >= 2 and any(y.startswith(x) for y in w)))
            if not hit:
                continue
            exact = sum(1 for x in q if x in w)
            scored.append((-hit, -exact, len(w - set(q)), len(name), name))
        scored.sort()
        return [name for *_, name in scored[:limit]]

    def shortlist(self, text: str, limit: int = SHORTLIST_SIZE) -> List[str]:
        """Database names that share a telling word with free text: candidates for the model."""
        wanted = {w for w in words(text) if len(w) >= 3 and w not in FILLER and not w.isdigit()}
        scored = []
        for name, w in self._words:
            hit = len(w & wanted)
            if hit:
                scored.append((-hit, len(w), name))
        scored.sort()
        return [name for *_, name in scored[:limit]]

    def check(self, name: str) -> Dict[str, Any]:
        """{in_db, match, suggestions} for one name, as the editor shows it."""
        match = self.find(name) if self.available else None
        return {"in_db": bool(match) or not self.available, "match": match,
                "suggestions": [] if match else self.suggest(name)}


def index_for(user_id: str) -> Index:
    return Index(load_names(user_id))


def check_names(user_id: str, names: Sequence[str]) -> Dict[str, Dict[str, Any]]:
    index = index_for(user_id)
    return {n: index.check(n) for n in names if n and n.strip()}


# ── adding what's new ────────────────────────────────────────────────────────

def add_missing(user_id: str, names: Sequence[str]) -> List[str]:
    """Add exercises that aren't in the database yet to the user's custom exercises.
    Returns the names added. Never raises: logging the session matters more."""
    added: List[str] = []
    try:
        index = index_for(user_id)
        if not index.available:
            return added
        seen = set()
        for name in names:
            name = (name or "").strip()
            key = normalize(name)
            if not key or key in seen or key == "unknown exercise" or index.find(name):
                continue
            seen.add(key)
            if _create is not None:
                ok = _create(user_id, name)
            else:
                service = _service()
                ok = bool(service and service._create_default_custom_exercise(user_id, name[:100]))
            if ok:
                added.append(name)
    except Exception as e:   # noqa: BLE001
        logger.warning(f"Garmin: couldn't add new exercises to the database: {e}")
    return added
