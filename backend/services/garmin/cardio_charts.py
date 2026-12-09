"""
Chart data for a cardio activity, built from the watch file's per-second
samples and laps. Pure functions, no Firestore access.

The result is a plain dict saved on the cardio session as `charts`:

  laps      [{n, distance_m, time_s, speed, avg_hr, max_hr, cadence, rest}]
            the watch's laps, or one per mile when the watch recorded a single lap
  laps_source  'watch' | 'distance'
  zones     {seconds: [z1..z5], bounds: [lowest bpm of z1..z5], source: 'watch' | 'estimated'}
  samples   {t, d, speed, hr, alt, cad, lat, lon}: parallel lists, at most MAX_SAMPLES long
            (t seconds from the start, d metres, speed m/s, alt metres, cad per minute)
  thumb     [x0, y0, x1, y1, ...] the route as 0-100 integers, for a small sketch

Keys are left out when the watch recorded nothing for them. Lists are flat
because Firestore does not store lists of lists.
"""

import math
from datetime import datetime
from typing import Any, Dict, List, Optional, Sequence

MAX_SAMPLES = 200
THUMB_POINTS = 48
MILE_M = 1609.344
MIN_GPS_POINTS = 10
MAX_SAMPLE_GAP_S = 10        # a longer gap between samples is a pause, not time in a zone
ZONE_FRACTIONS = (0.5, 0.6, 0.7, 0.8, 0.9)   # zone floors as a share of max heart rate
SEMICIRCLE_DEG = 180.0 / 2 ** 31
# The watch counts one foot for these; steps per minute is double.
STEP_SPORTS = {"running", "walking", "hiking"}
REST_INTENSITIES = {"rest", "recovery"}


def _num(value: Any) -> Optional[float]:
    return float(value) if isinstance(value, (int, float)) and not isinstance(value, bool) else None


def _mean(values: Sequence[Optional[float]]) -> Optional[float]:
    vals = [v for v in values if v is not None]
    return sum(vals) / len(vals) if vals else None


def _round(value: Optional[float], digits: int = 0):
    if value is None:
        return None
    return round(value, digits) if digits else int(round(value))


def clean_records(records: List[Dict[str, Any]], sport: Optional[str]) -> List[Dict[str, Any]]:
    """Samples in time order with t (seconds from the first sample) and plain units."""
    timed = sorted((r for r in records if isinstance(r.get("timestamp"), datetime)), key=lambda r: r["timestamp"])
    if not timed:
        return []
    start = timed[0]["timestamp"]
    cadence_factor = 2 if sport in STEP_SPORTS else 1
    out = []
    for r in timed:
        lat, lon = _num(r.get("lat")), _num(r.get("lon"))
        if lat is None or lon is None:
            lat = lon = None
        else:
            lat, lon = lat * SEMICIRCLE_DEG, lon * SEMICIRCLE_DEG
        cad = _num(r.get("cadence"))
        out.append({
            "t": (r["timestamp"] - start).total_seconds(),
            "d": _num(r.get("distance")),
            "speed": _num(r.get("speed")),
            "hr": _num(r.get("heart_rate")) or None,
            "alt": _num(r.get("altitude")),
            "cad": cad * cadence_factor if cad else None,
            "lat": lat,
            "lon": lon,
        })
    return out


# ── samples ──────────────────────────────────────────────────────────────────

def _samples(recs: List[Dict[str, Any]]) -> Optional[Dict[str, List]]:
    if len(recs) < 2:
        return None
    size = max(1, math.ceil(len(recs) / MAX_SAMPLES))
    out: Dict[str, List] = {k: [] for k in ("t", "d", "speed", "hr", "alt", "cad", "lat", "lon")}
    for i in range(0, len(recs), size):
        bucket = recs[i:i + size]
        speed = _mean([r["speed"] for r in bucket])
        if speed is None:   # no speed field: work it out from distance over the bucket
            nxt = recs[min(i + size, len(recs) - 1)]
            d0, d1, dt = bucket[0]["d"], nxt["d"], nxt["t"] - bucket[0]["t"]
            if d0 is not None and d1 is not None and dt > 0:
                speed = max(0.0, (d1 - d0) / dt)
        located = next((r for r in bucket if r["lat"] is not None), None)
        out["t"].append(_round(bucket[0]["t"]))
        out["d"].append(_round(next((r["d"] for r in bucket if r["d"] is not None), None)))
        out["speed"].append(_round(speed, 2))
        out["hr"].append(_round(_mean([r["hr"] for r in bucket])))
        out["alt"].append(_round(_mean([r["alt"] for r in bucket])))
        out["cad"].append(_round(_mean([r["cad"] for r in bucket])))
        out["lat"].append(_round(located["lat"], 5) if located else None)
        out["lon"].append(_round(located["lon"], 5) if located else None)
    if sum(1 for v in out["lat"] if v is not None) < MIN_GPS_POINTS:
        out.pop("lat")
        out.pop("lon")
    for key in ("d", "speed", "hr", "alt", "cad"):
        if all(v is None for v in out[key]):
            out.pop(key)
    return out if len(out) > 1 else None


def _thumb(samples: Optional[Dict[str, List]]) -> Optional[List[int]]:
    """The route squeezed into a 100 x 100 box, north up, as a flat list of integers."""
    if not samples or "lat" not in samples:
        return None
    pts = [(lat, lon) for lat, lon in zip(samples["lat"], samples["lon"]) if lat is not None]
    step = max(1, math.ceil(len(pts) / THUMB_POINTS))
    pts = pts[::step] + ([pts[-1]] if (len(pts) - 1) % step else [])
    squeeze = math.cos(math.radians(pts[0][0]))
    xs = [lon * squeeze for _, lon in pts]
    ys = [lat for lat, _ in pts]
    span = max(max(xs) - min(xs), max(ys) - min(ys)) or 1.0
    off_x = (100 - (max(xs) - min(xs)) / span * 100) / 2
    off_y = (100 - (max(ys) - min(ys)) / span * 100) / 2
    flat: List[int] = []
    for x, y in zip(xs, ys):
        flat.append(int(round(off_x + (x - min(xs)) / span * 100)))
        flat.append(int(round(off_y + (max(ys) - y) / span * 100)))
    return flat


# ── laps ─────────────────────────────────────────────────────────────────────

def _watch_laps(laps: List[Dict[str, Any]], sport: Optional[str]) -> List[Dict[str, Any]]:
    cadence_factor = 2 if sport in STEP_SPORTS else 1
    out = []
    for lap in laps:
        time_s = _num(lap.get("total_timer_time")) or _num(lap.get("total_elapsed_time"))
        if not time_s:
            continue
        distance = _num(lap.get("total_distance")) or None
        speed = distance / time_s if distance else (_num(lap.get("enhanced_avg_speed")) or _num(lap.get("avg_speed")))
        cad = _num(lap.get("avg_running_cadence")) or _num(lap.get("avg_cadence"))
        out.append({
            "n": len(out) + 1,
            "distance_m": _round(distance, 1),
            "time_s": _round(time_s, 1),
            "speed": _round(speed, 3) if speed else None,
            "avg_hr": _round(_num(lap.get("avg_heart_rate")) or None),
            "max_hr": _round(_num(lap.get("max_heart_rate")) or None),
            "cadence": _round(cad * cadence_factor) if cad else None,
            "rest": str(lap.get("intensity")) in REST_INTENSITIES,
        })
    return out


def _time_at(recs: List[Dict[str, Any]], distance: float) -> Optional[float]:
    """Seconds from the start when this distance was reached, between the two nearest samples."""
    prev = None
    for r in recs:
        if r["d"] is None:
            continue
        if r["d"] >= distance:
            if prev is None or r["d"] == prev["d"]:
                return r["t"]
            share = (distance - prev["d"]) / (r["d"] - prev["d"])
            return prev["t"] + share * (r["t"] - prev["t"])
        prev = r
    return None


def _distance_laps(recs: List[Dict[str, Any]], unit_m: float = MILE_M) -> List[Dict[str, Any]]:
    """One lap per mile from the samples' running distance, plus what is left over."""
    with_d = [r for r in recs if r["d"] is not None]
    if len(with_d) < 2:
        return []
    total, end_t = with_d[-1]["d"], with_d[-1]["t"]
    if total < unit_m * 1.5:
        return []
    marks = [with_d[0]["t"]]
    edges = [0.0]
    k = 1
    while k * unit_m <= total:
        t = _time_at(with_d, k * unit_m)
        if t is None:
            break
        marks.append(t)
        edges.append(k * unit_m)
        k += 1
    if total - edges[-1] > 50:
        marks.append(end_t)
        edges.append(total)
    out = []
    for i in range(1, len(marks)):
        t0, t1 = marks[i - 1], marks[i]
        if t1 <= t0:
            continue
        inside = [r for r in recs if t0 <= r["t"] <= t1]
        distance = edges[i] - edges[i - 1]
        out.append({
            "n": len(out) + 1,
            "distance_m": _round(distance, 1),
            "time_s": _round(t1 - t0, 1),
            "speed": _round(distance / (t1 - t0), 3),
            "avg_hr": _round(_mean([r["hr"] for r in inside])),
            "max_hr": _round(max((r["hr"] for r in inside if r["hr"]), default=None)),
            "cadence": _round(_mean([r["cad"] for r in inside])),
            "rest": False,
        })
    return out


# ── heart-rate zones ─────────────────────────────────────────────────────────

def _watch_zones(time_in_zone: List[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    """The watch's own time in each zone for the whole session, when it wrote one."""
    for msg in time_in_zone:
        if str(msg.get("reference_mesg")) not in ("session", "18"):
            continue
        times = msg.get("time_in_hr_zone")
        bounds = msg.get("hr_zone_high_boundary")
        if not isinstance(times, (list, tuple)) or len(times) < 6:
            continue
        secs = [_num(v) or 0.0 for v in times]
        zones = secs[1:6]
        zones[4] += sum(secs[6:])      # anything above zone 5 counts as zone 5
        if sum(zones) <= 0:
            continue
        out: Dict[str, Any] = {"seconds": [_round(z) for z in zones], "source": "watch"}
        if isinstance(bounds, (list, tuple)) and len(bounds) >= 5 and all(_num(b) for b in bounds[:5]):
            out["bounds"] = [_round(_num(b)) for b in bounds[:5]]
        return out
    return None


def _max_heart_rate(zones_target: List[Dict[str, Any]], user_profile: List[Dict[str, Any]],
                    time_in_zone: List[Dict[str, Any]]) -> Optional[float]:
    for msgs, key in ((zones_target, "max_heart_rate"), (time_in_zone, "max_heart_rate"),
                      (user_profile, "default_max_heart_rate")):
        for msg in msgs:
            value = _num(msg.get(key))
            if value and 100 <= value <= 240:
                return value
    for msg in user_profile:
        age = _num(msg.get("age"))
        if age and 10 <= age <= 100:
            return 220 - age
    return None


def _estimated_zones(recs: List[Dict[str, Any]], max_hr: Optional[float]) -> Optional[Dict[str, Any]]:
    if not max_hr:
        return None
    bounds = [round(max_hr * f) for f in ZONE_FRACTIONS]
    seconds = [0.0] * 5
    for prev, cur in zip(recs, recs[1:]):
        if prev["hr"] is None:
            continue
        dt = cur["t"] - prev["t"]
        if dt <= 0 or dt > MAX_SAMPLE_GAP_S:
            continue
        zone = sum(1 for b in bounds if prev["hr"] >= b)
        if zone:
            seconds[zone - 1] += dt
    if sum(seconds) <= 0:
        return None
    return {"seconds": [_round(s) for s in seconds], "bounds": bounds, "source": "estimated"}


# ── everything ───────────────────────────────────────────────────────────────

def build_charts(msgs: Dict[str, List[Dict[str, Any]]], sport: Optional[str]) -> Dict[str, Any]:
    """msgs: the FIT messages by name (record, lap, time_in_zone, zones_target, user_profile)."""
    recs = clean_records(msgs.get("record") or [], sport)
    charts: Dict[str, Any] = {}

    laps = _watch_laps(msgs.get("lap") or [], sport)
    source = "watch"
    if len(laps) <= 1:
        by_distance = _distance_laps(recs)
        if by_distance:
            laps, source = by_distance, "distance"
    if len(laps) > 1:
        charts["laps"] = laps
        charts["laps_source"] = source

    time_in_zone = msgs.get("time_in_zone") or []
    zones = _watch_zones(time_in_zone) or _estimated_zones(
        recs, _max_heart_rate(msgs.get("zones_target") or [], msgs.get("user_profile") or [], time_in_zone))
    if zones:
        charts["zones"] = zones

    samples = _samples(recs)
    if samples:
        charts["samples"] = samples
        thumb = _thumb(samples)
        if thumb:
            charts["thumb"] = thumb
    return charts


def without_samples(charts: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    """The small part of the charts, for lists: laps, zones and the route sketch."""
    if not charts:
        return charts
    light = {k: v for k, v in charts.items() if k != "samples"}
    if "samples" in charts:
        light["has_samples"] = True
    return light
