"""
Garmin import API: upload a FIT file, review the proposed match, save, undo.
All endpoints require sign-in.
"""

import logging
from typing import Any, Dict, List

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile

from ..middleware.auth import extract_user_email, extract_user_id, get_current_user
from ..models.garmin import (
    GarminActivityItem,
    GarminActivityStatusUpdate,
    GarminConnectionStatus,
    GarminConnectionUpdate,
    GarminConnectRequest,
    GarminExerciseCheckRequest,
    GarminExerciseMapUpdate,
    GarminImportConfirmRequest,
    GarminImportPreview,
    GarminImportResult,
    GarminLogSetsRequest,
    GarminNoteUpdate,
    GarminSetLog,
    GarminSetLogRequest,
    GarminSyncResult,
    GarminUndoRequest,
)
from ..services.firebase_service import firebase_service
from ..services.garmin import exercise_db, import_service, notes, set_log, sync_service
from ..services.garmin.secret_box import SecretBoxError
from ..services.garmin.fit_parser import MAX_FIT_BYTES, FitParseError

router = APIRouter(prefix="/api/v3/garmin", tags=["Garmin"])
logger = logging.getLogger(__name__)


def _require(current_user: Dict[str, Any]) -> str:
    user_id = extract_user_id(current_user)
    if not user_id:
        raise HTTPException(status_code=401, detail="Sign in to import Garmin activities")
    if not firebase_service.is_available():
        raise HTTPException(status_code=503, detail="Import is temporarily unavailable")
    return user_id


def _raise(e: import_service.GarminImportError):
    raise HTTPException(status_code=e.status_code, detail=str(e))


@router.post("/import/parse-file", response_model=GarminImportPreview)
async def parse_file(file: UploadFile = File(...), current_user: Dict[str, Any] = Depends(get_current_user)):
    """Read a .fit (or Garmin Connect .zip) file and propose how to import it. Saves nothing."""
    user_id = _require(current_user)
    blob = await file.read(MAX_FIT_BYTES + 1)
    if not blob:
        raise HTTPException(status_code=400, detail="The file is empty")
    try:
        return await import_service.build_preview(user_id, blob)
    except FitParseError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except import_service.GarminImportError as e:
        _raise(e)


@router.post("/import/confirm", response_model=GarminImportResult)
async def confirm_import(req: GarminImportConfirmRequest, current_user: Dict[str, Any] = Depends(get_current_user)):
    user_id = _require(current_user)
    try:
        result = await import_service.confirm(user_id, req)
    except import_service.GarminImportError as e:
        _raise(e)
    if req.pending_id:
        await sync_service.mark_imported(user_id, req.pending_id, result)
    logger.info(f"Garmin import for {user_id}: {result.action} -> {result.session_id}")
    return result


@router.post("/import/set-log", response_model=GarminSetLog)
async def open_set_log(req: GarminSetLogRequest, current_user: Dict[str, Any] = Depends(get_current_user)):
    """A Garmin activity as an editable, time-ordered list of every set. Saves nothing."""
    user_id = _require(current_user)
    try:
        activity = req.activity
        if activity is None:
            if not req.pending_id:
                raise HTTPException(status_code=400, detail="Give an activity or a Garmin activity ID")
            activity = await sync_service.load_activity(user_id, req.pending_id)
        return await set_log.build(user_id, activity, req.pending_id, req.weight_unit,
                                   req.tz_offset_minutes, req.notes)
    except import_service.GarminImportError as e:
        _raise(e)


@router.get("/import/set-log/session/{session_id}", response_model=GarminSetLog)
async def reopen_set_log(session_id: str, current_user: Dict[str, Any] = Depends(get_current_user)):
    """The stored set log of an imported session, to correct it."""
    user_id = _require(current_user)
    try:
        return await set_log.reopen(user_id, session_id)
    except import_service.GarminImportError as e:
        _raise(e)


@router.post("/import/log-sets", response_model=GarminImportResult)
async def log_sets(req: GarminLogSetsRequest, current_user: Dict[str, Any] = Depends(get_current_user)):
    """Save an edited set log as a session linked to the Garmin activity (or update an imported one)."""
    user_id = _require(current_user)
    try:
        result = await set_log.save(user_id, req)
    except import_service.GarminImportError as e:
        _raise(e)
    if not req.session_id:
        if req.pending_id:
            await sync_service.mark_imported(user_id, req.pending_id, result)
        for other in result.linked_activity_ids:    # nearby cardio saved into the same session
            await sync_service.mark_imported(user_id, other, result)
    return result


@router.post("/import/undo")
async def undo_import(req: GarminUndoRequest, current_user: Dict[str, Any] = Depends(get_current_user)):
    user_id = _require(current_user)
    try:
        result = await import_service.undo(user_id, req.session_id, req.session_type)
    except import_service.GarminImportError as e:
        _raise(e)
    await sync_service.after_undo(user_id, req.session_id)
    return result


@router.get("/exercise-map")
async def get_exercise_map(current_user: Dict[str, Any] = Depends(get_current_user)):
    user_id = _require(current_user)
    return {"mappings": await import_service.load_exercise_map(user_id)}


@router.put("/exercise-map")
async def put_exercise_map(req: GarminExerciseMapUpdate, current_user: Dict[str, Any] = Depends(get_current_user)):
    user_id = _require(current_user)
    return {"mappings": await import_service.save_exercise_map(user_id, req.mappings)}


@router.post("/exercises/check")
async def check_exercises(req: GarminExerciseCheckRequest, current_user: Dict[str, Any] = Depends(get_current_user)):
    """Whether each name is in the exercise database (global + the user's own), with the closest
    database exercises when it isn't. Also serves the editor's "search for a closer match"."""
    user_id = _require(current_user)
    return {"results": exercise_db.check_names(user_id, [n[:100] for n in req.names])}


# ── Workout notes (matched to the watch's sets when a set log opens) ─────────

@router.get("/notes")
async def get_notes(current_user: Dict[str, Any] = Depends(get_current_user)):
    user_id = _require(current_user)
    return {"notes": await notes.list_notes(user_id), "matching_available": notes.is_available()}


@router.put("/notes/{date}")
async def put_note(date: str, req: GarminNoteUpdate, current_user: Dict[str, Any] = Depends(get_current_user)):
    """Save what the user did on a day, in their own words. Empty text deletes the notes."""
    user_id = _require(current_user)
    try:
        return {"note": await notes.save_note(user_id, date, req.text)}
    except import_service.GarminImportError as e:
        _raise(e)


# ── Personal API key sync (owner only: Garmin's Personal API terms) ─────────

def _require_sync(current_user: Dict[str, Any]) -> str:
    user_id = _require(current_user)
    if not sync_service.is_allowed(extract_user_email(current_user)):
        raise HTTPException(status_code=403, detail="Garmin sync isn't available for this account. "
                                                    "You can still import files from History.")
    return user_id


@router.get("/connection", response_model=GarminConnectionStatus)
async def get_connection(current_user: Dict[str, Any] = Depends(get_current_user)):
    user_id = _require(current_user)
    return await sync_service.status(user_id, extract_user_email(current_user))


@router.put("/connection", response_model=GarminConnectionStatus)
async def put_connection(req: GarminConnectRequest, current_user: Dict[str, Any] = Depends(get_current_user)):
    user_id = _require_sync(current_user)
    try:
        return await sync_service.connect(user_id, extract_user_email(current_user), req)
    except import_service.GarminImportError as e:
        _raise(e)
    except SecretBoxError as e:
        raise HTTPException(status_code=503, detail=str(e))


@router.patch("/connection", response_model=GarminConnectionStatus)
async def patch_connection(req: GarminConnectionUpdate, current_user: Dict[str, Any] = Depends(get_current_user)):
    user_id = _require_sync(current_user)
    try:
        return await sync_service.update(user_id, extract_user_email(current_user), req.auto_import)
    except import_service.GarminImportError as e:
        _raise(e)


@router.delete("/connection")
async def delete_connection(current_user: Dict[str, Any] = Depends(get_current_user)):
    user_id = _require(current_user)   # anyone may remove their own stored key
    await sync_service.disconnect(user_id)
    return {"success": True}


@router.post("/sync", response_model=GarminSyncResult)
async def run_sync(current_user: Dict[str, Any] = Depends(get_current_user)):
    user_id = _require_sync(current_user)
    try:
        return await sync_service.sync(user_id)
    except import_service.GarminImportError as e:
        _raise(e)


# ── Garmin page ──────────────────────────────────────────────────────────────

@router.get("/activities", response_model=List[GarminActivityItem])
async def get_activities(status: str = None, current_user: Dict[str, Any] = Depends(get_current_user)):
    """Everything from Garmin, newest first: synced activities (any status) and file uploads."""
    user_id = _require(current_user)
    return await sync_service.list_activities(user_id, status)


@router.get("/activities/{activity_id}/preview", response_model=GarminImportPreview)
async def get_activity_preview(activity_id: str, current_user: Dict[str, Any] = Depends(get_current_user)):
    user_id = _require_sync(current_user)
    try:
        return await sync_service.activity_preview(user_id, activity_id)
    except import_service.GarminImportError as e:
        _raise(e)


@router.patch("/activities/{activity_id}", response_model=GarminActivityItem)
async def patch_activity(activity_id: str, req: GarminActivityStatusUpdate,
                         current_user: Dict[str, Any] = Depends(get_current_user)):
    """Dismiss an activity, or put a dismissed one back on the review list."""
    user_id = _require_sync(current_user)
    try:
        return await sync_service.set_status(user_id, activity_id, req.status)
    except import_service.GarminImportError as e:
        _raise(e)


@router.get("/cardio-charts/{session_id}")
async def get_cardio_charts(session_id: str, current_user: Dict[str, Any] = Depends(get_current_user)):
    """Route, laps, heart-rate zones and samples for one cardio session ({} when it has none)."""
    try:
        return await sync_service.session_charts(_require(current_user), session_id)
    except import_service.GarminImportError as e:
        _raise(e)


@router.post("/activities/dismiss-all")
async def dismiss_all(current_user: Dict[str, Any] = Depends(get_current_user)):
    user_id = _require_sync(current_user)
    return {"success": True, "dismissed": await sync_service.dismiss_all(user_id)}
