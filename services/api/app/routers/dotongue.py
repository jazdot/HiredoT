"""doTongue Studio API router: persona bank & async OmniVoice TTS job queue.

Uses an isolated SQLite database + filesystem folder (`DOTONGUE_STORAGE_DIR`)
so existing HireDoT PostgreSQL tables are never modified. All calls to the
remote OmniVoice gateway (`DOTONGUE_TTS_BASE_URL`) happen server-side with
`DOTONGUE_TTS_API_KEY` (falling back to `DEFAULT_LLM_API_KEY`); neither the
remote URL nor API key is ever returned to clients.
"""

from __future__ import annotations

import asyncio
import logging
import mimetypes
import os
import re
import sqlite3
import threading
import time
import uuid
import wave
from datetime import UTC, datetime
from pathlib import Path
from typing import Literal, Optional

import httpx
from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.responses import FileResponse, StreamingResponse
from pydantic import BaseModel, Field

from app.core.config import get_settings
from app.core.security import get_current_user
from app.models.auth import User

logger = logging.getLogger("hiredot.dotongue")

router = APIRouter(prefix="/api/dotongue", tags=["dotongue"])

ALLOWED_EXTS = {".wav", ".mp3", ".m4a", ".ogg", ".flac", ".webm"}
SUPPORTED_FORMATS = ["WAV", "MP3", "M4A", "OGG", "FLAC", "WEBM"]
MAX_FILE_BYTES = 25 * 1024 * 1024
MAX_TEXT_CHARS = 2000
UNSUPPORTED_FORMAT_MSG = "Unsupported format. Use WAV, MP3, M4A, OGG, FLAC, or WEBM."
ACTIVE_STATUSES = ("queued", "normalizing", "synthesizing")

_db_lock = threading.RLock()
_db_initialized_path: Optional[str] = None
_job_queue: Optional[asyncio.Queue[str]] = None
_worker_task: Optional[asyncio.Task[None]] = None
_meta_cache: dict[str, float | str] = {
    "model": "k2-fsa/OmniVoice",
    "avg_rtf": 6.0,
    "avg_ttfa_ms": 20000.0,
    "avg_norm_ms": 4000.0,
}

CONTENT_TYPE_MAP = {
    ".wav": "audio/wav",
    ".mp3": "audio/mpeg",
    ".m4a": "audio/mp4",
    ".ogg": "audio/ogg",
    ".flac": "audio/flac",
    ".webm": "audio/webm",
}


class PersonaPatch(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=80)
    style_tag: Optional[str] = Field(default=None, max_length=32)
    transcript: Optional[str] = Field(default=None, max_length=1000)


class SpeechCreate(BaseModel):
    text: str = Field(..., min_length=1, max_length=MAX_TEXT_CHARS)
    title: Optional[str] = Field(default=None, max_length=80)
    language: Literal["auto", "ml", "manglish", "en"] = "auto"
    speed: float = Field(default=1.0, ge=0.75, le=1.5)


class SpeechPatch(BaseModel):
    title: str = Field(..., min_length=1, max_length=80)


def _now_iso() -> str:
    return datetime.now(UTC).isoformat()


def _parse_iso_ts(raw: Optional[str]) -> Optional[float]:
    if not raw:
        return None
    try:
        return datetime.fromisoformat(raw.replace("Z", "+00:00")).timestamp()
    except Exception:
        return None


def _storage_dirs() -> tuple[Path, Path, Path, Path]:
    settings = get_settings()
    base = Path(settings.dotongue_storage_dir).resolve()
    samples = base / "samples"
    speeches = base / "speeches"
    db_path = base / "dotongue.db"
    samples.mkdir(parents=True, exist_ok=True)
    speeches.mkdir(parents=True, exist_ok=True)
    return base, samples, speeches, db_path


def _conn() -> sqlite3.Connection:
    global _db_initialized_path
    _, _, _, db_path = _storage_dirs()
    c = sqlite3.connect(str(db_path), timeout=15.0, check_same_thread=False)
    c.row_factory = sqlite3.Row
    c.execute("PRAGMA foreign_keys = ON;")
    if _db_initialized_path != str(db_path):
        with _db_lock:
            c.execute("PRAGMA journal_mode = WAL;")
            c.executescript(
                """
                CREATE TABLE IF NOT EXISTS personas (
                    id TEXT PRIMARY KEY,
                    owner_user_id TEXT NOT NULL,
                    remote_voice_id TEXT NOT NULL UNIQUE,
                    name TEXT NOT NULL,
                    style_tag TEXT,
                    transcript TEXT NOT NULL DEFAULT '',
                    sample_filename TEXT NOT NULL,
                    sample_duration_sec REAL NOT NULL DEFAULT 0.0,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_personas_owner ON personas(owner_user_id);

                CREATE TABLE IF NOT EXISTS speeches (
                    id TEXT PRIMARY KEY,
                    owner_user_id TEXT NOT NULL,
                    persona_id TEXT NOT NULL,
                    title TEXT NOT NULL,
                    input_text TEXT NOT NULL,
                    language TEXT NOT NULL DEFAULT 'auto',
                    speed REAL NOT NULL DEFAULT 1.0,
                    audio_filename TEXT NOT NULL DEFAULT '',
                    duration_sec REAL NOT NULL DEFAULT 0.0,
                    generation_ms REAL NOT NULL DEFAULT 0.0,
                    status TEXT NOT NULL DEFAULT 'ready',
                    error_message TEXT NOT NULL DEFAULT '',
                    est_total_sec REAL NOT NULL DEFAULT 25.0,
                    started_at TEXT,
                    created_at TEXT NOT NULL,
                    FOREIGN KEY (persona_id) REFERENCES personas(id) ON DELETE CASCADE
                );
                CREATE INDEX IF NOT EXISTS idx_speeches_persona ON speeches(persona_id);
                CREATE INDEX IF NOT EXISTS idx_speeches_owner ON speeches(owner_user_id);
                """
            )
            # Non-destructive migrations for existing DBs
            p_cols = {r[1] for r in c.execute("PRAGMA table_info(personas)").fetchall()}
            if "transcript" not in p_cols:
                c.execute("ALTER TABLE personas ADD COLUMN transcript TEXT NOT NULL DEFAULT ''")

            s_cols = {r[1] for r in c.execute("PRAGMA table_info(speeches)").fetchall()}
            if "status" not in s_cols:
                c.execute("ALTER TABLE speeches ADD COLUMN status TEXT NOT NULL DEFAULT 'ready'")
            if "error_message" not in s_cols:
                c.execute("ALTER TABLE speeches ADD COLUMN error_message TEXT NOT NULL DEFAULT ''")
            if "est_total_sec" not in s_cols:
                c.execute("ALTER TABLE speeches ADD COLUMN est_total_sec REAL NOT NULL DEFAULT 25.0")
            if "started_at" not in s_cols:
                c.execute("ALTER TABLE speeches ADD COLUMN started_at TEXT")

            # Mark orphaned in-flight jobs from a prior container restart as failed
            c.execute(
                """
                UPDATE speeches
                SET status = 'failed', error_message = 'Interrupted — tap retry'
                WHERE status IN ('queued', 'normalizing', 'synthesizing')
                """
            )
            c.commit()
            _db_initialized_path = str(db_path)
    return c


def _tts_config() -> tuple[str, dict[str, str]]:
    settings = get_settings()
    base = (settings.dotongue_tts_base_url or "").strip().rstrip("/")
    if base.endswith("/v1"):
        base = base[:-3]
    api_key = settings.resolved_dotongue_api_key()
    headers = {"Authorization": f"Bearer {api_key}"} if api_key else {}
    return base, headers


def _safe_filename(raw: str, fallback: str = "audio") -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9_-]+", "-", (raw or "").strip()).strip("-_")
    return (cleaned[:48] or fallback).lower()


def _auto_title(text: str) -> str:
    collapsed = re.sub(r"\s+", " ", (text or "").strip())
    if len(collapsed) <= 36:
        return collapsed or "Untitled"
    return collapsed[:35].rstrip() + "…"


def _estimate_total_sec(text: str, language: str) -> float:
    trimmed = (text or "").strip()
    if not trimmed:
        return 10.0
    words = max(1, len(trimmed.split()))
    est_audio = max(2.0, min(35.0, words / 2.2))
    has_latin_or_digits = bool(re.search(r"[A-Za-z0-9]", trimmed))
    avg_norm_ms = float(_meta_cache.get("avg_norm_ms", 4000.0))
    avg_rtf = float(_meta_cache.get("avg_rtf", 6.0))
    norm_s = (min(8000.0, avg_norm_ms) / 1000.0) if (has_latin_or_digits and language != "en") else 0.2
    return round(max(6.0, norm_s + est_audio * avg_rtf * 1.05), 1)


def _detect_ext(raw_bytes: bytes, filename: str) -> str:
    ext = Path(filename or "").suffix.lower()
    head = raw_bytes[:32]
    magic_ok = False
    detected = ext
    if len(head) >= 12 and head[:4] == b"RIFF" and head[8:12] == b"WAVE":
        magic_ok, detected = True, ".wav"
    elif head[:4] == b"fLaC":
        magic_ok, detected = True, ".flac"
    elif head[:4] == b"OggS":
        magic_ok, detected = True, ".ogg"
    elif head[:3] == b"ID3" or (len(head) >= 2 and head[0] == 0xFF and (head[1] & 0xE0) == 0xE0):
        magic_ok, detected = True, ".mp3"
    elif len(head) >= 12 and head[4:8] == b"ftyp":
        magic_ok, detected = True, ".m4a"
    elif head[:4] == b"\x1a\x45\xdf\xa3":
        magic_ok, detected = True, ".webm"

    if ext and ext not in ALLOWED_EXTS:
        raise HTTPException(status_code=400, detail=UNSUPPORTED_FORMAT_MSG)
    if not magic_ok:
        raise HTTPException(status_code=400, detail=UNSUPPORTED_FORMAT_MSG)
    return detected if detected in ALLOWED_EXTS else ext


def _wav_duration_sec(path: Path) -> float:
    try:
        with wave.open(str(path), "rb") as wf:
            frames = wf.getnframes()
            rate = wf.getframerate()
            return round(frames / float(rate), 3) if rate > 0 else 0.0
    except Exception:
        return 0.0


def _serve_audio_with_range(
    file_path: Path,
    request: Request,
    media_type: str,
    download_name: Optional[str] = None,
):
    if not file_path.exists():
        raise HTTPException(status_code=404, detail="Audio file not found.")

    file_size = file_path.stat().st_size
    headers = {"Accept-Ranges": "bytes"}
    if download_name:
        headers["Content-Disposition"] = f'attachment; filename="{download_name}"'

    range_header = request.headers.get("range")
    if not range_header:
        return FileResponse(path=str(file_path), media_type=media_type, headers=headers)

    m = re.fullmatch(r"bytes=(\d*)-(\d*)", range_header.strip())
    if not m:
        return FileResponse(path=str(file_path), media_type=media_type, headers=headers)

    start_s, end_s = m.group(1), m.group(2)
    start = int(start_s) if start_s else 0
    end = int(end_s) if end_s else file_size - 1
    if start >= file_size or start > end:
        raise HTTPException(status_code=416, detail="Range not satisfiable")
    end = min(end, file_size - 1)
    chunk_len = end - start + 1

    def iter_file():
        with open(file_path, "rb") as fh:
            fh.seek(start)
            remaining = chunk_len
            while remaining > 0:
                chunk = fh.read(min(65536, remaining))
                if not chunk:
                    break
                remaining -= len(chunk)
                yield chunk

    headers["Content-Range"] = f"bytes {start}-{end}/{file_size}"
    headers["Content-Length"] = str(chunk_len)
    return StreamingResponse(iter_file(), status_code=206, media_type=media_type, headers=headers)


def _persona_dict(row: sqlite3.Row, speech_count: int = 0, last_activity_at: Optional[str] = None) -> dict:
    pid = row["id"]
    keys = set(row.keys())
    return {
        "id": pid,
        "remote_voice_id": row["remote_voice_id"],
        "name": row["name"],
        "style_tag": row["style_tag"],
        "transcript": (row["transcript"] or "") if "transcript" in keys else "",
        "sample_filename": row["sample_filename"],
        "sample_duration_sec": round(float(row["sample_duration_sec"] or 0.0), 3),
        "sample_url": f"/api/dotongue/personas/{pid}/sample",
        "speech_count": int(speech_count),
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
        "last_activity_at": last_activity_at or row["updated_at"],
    }


def _speech_dict(row: sqlite3.Row) -> dict:
    sid = row["id"]
    keys = set(row.keys())
    status = (row["status"] if "status" in keys else "ready") or "ready"
    error_message = (row["error_message"] if "error_message" in keys else "") or ""
    est_total_sec = float((row["est_total_sec"] if "est_total_sec" in keys else 25.0) or 25.0)
    started_at = row["started_at"] if "started_at" in keys else None

    elapsed_sec = 0.0
    if status in ACTIVE_STATUSES:
        ref_ts = _parse_iso_ts(started_at) or _parse_iso_ts(row["created_at"])
        if ref_ts is not None:
            elapsed_sec = max(0.0, time.time() - ref_ts)
    elif status == "ready" and row["generation_ms"]:
        elapsed_sec = float(row["generation_ms"]) / 1000.0

    return {
        "id": sid,
        "persona_id": row["persona_id"],
        "title": row["title"],
        "input_text": row["input_text"],
        "language": row["language"],
        "speed": float(row["speed"]),
        "status": status,
        "error_message": error_message,
        "est_total_sec": round(est_total_sec, 1),
        "elapsed_sec": round(elapsed_sec, 1),
        "started_at": started_at,
        "duration_sec": round(float(row["duration_sec"] or 0.0), 3),
        "generation_ms": round(float(row["generation_ms"] or 0.0), 1),
        "audio_url": f"/api/dotongue/speeches/{sid}/audio",
        "download_url": f"/api/dotongue/speeches/{sid}/audio?download=1",
        "created_at": row["created_at"],
    }


async def _reupload_remote_voice(
    client: httpx.AsyncClient,
    base: str,
    headers: dict[str, str],
    remote_voice_id: str,
    sample_path: Path,
    style_tag: Optional[str],
    ref_text: str = "",
) -> bool:
    if not sample_path.exists():
        return False
    ext = sample_path.suffix.lower() or ".wav"
    data = sample_path.read_bytes()
    try:
        r = await client.post(
            f"{base}/v1/audio/voices",
            headers=headers,
            data={
                "voice_id": remote_voice_id,
                "ref_text": ref_text or "",
                "emotion_tag": style_tag or "neutral",
            },
            files={"file": (f"{remote_voice_id}{ext}", data, CONTENT_TYPE_MAP.get(ext, "audio/wav"))},
            timeout=60.0,
        )
        return r.status_code == 200
    except Exception:
        return False


def _set_job_failed(speech_id: str, message: str) -> None:
    msg = (message or "Generation failed").strip()[:160]
    with _db_lock:
        c = _conn()
        try:
            c.execute(
                "UPDATE speeches SET status = 'failed', error_message = ? WHERE id = ?",
                (msg, speech_id),
            )
            c.commit()
        finally:
            c.close()


async def _process_speech_job(speech_id: str) -> None:
    _, samples_dir, speeches_dir, _ = _storage_dirs()
    with _db_lock:
        c = _conn()
        try:
            row = c.execute(
                """
                SELECT s.*, p.remote_voice_id, p.sample_filename, p.style_tag, p.transcript AS persona_transcript
                FROM speeches s
                JOIN personas p ON p.id = s.persona_id
                WHERE s.id = ?
                """,
                (speech_id,),
            ).fetchone()
            if not row or row["status"] != "queued":
                return
            now = _now_iso()
            c.execute(
                "UPDATE speeches SET status = 'synthesizing', started_at = ?, error_message = '' WHERE id = ?",
                (now, speech_id),
            )
            c.commit()
            remote_voice_id = row["remote_voice_id"]
            sample_path = samples_dir / row["sample_filename"]
            style_tag = row["style_tag"]
            transcript = (row["persona_transcript"] or "").strip()
            input_text = row["input_text"]
            language = row["language"]
            speed = float(row["speed"])
            persona_id = row["persona_id"]
        finally:
            c.close()

    if len(transcript) < 4:
        _set_job_failed(speech_id, "Add a transcript for this persona first")
        return

    base, headers = _tts_config()
    payload = {
        "model": "omnivoice",
        "input": input_text,
        "voice": remote_voice_id,
        "response_format": "wav",
        "language": language,
        "speed": speed,
        "stream": False,
    }

    t0 = time.perf_counter()
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(connect=5.0, read=150.0, write=15.0, pool=10.0)) as client:
            r = await client.post(f"{base}/v1/audio/speech", headers=headers, json=payload)
            if r.status_code == 404:
                logger.info("Remote voice %s missing; re-uploading sample+transcript", remote_voice_id)
                reok = await _reupload_remote_voice(
                    client, base, headers, remote_voice_id, sample_path, style_tag, transcript
                )
                if reok:
                    r = await client.post(f"{base}/v1/audio/speech", headers=headers, json=payload)
    except httpx.TimeoutException:
        logger.warning("Remote TTS timeout for speech %s", speech_id)
        _set_job_failed(speech_id, "Generation timed out")
        return
    except Exception as exc:
        logger.warning("Remote TTS synthesis error for speech %s: %s", speech_id, exc)
        _set_job_failed(speech_id, "Voice service unavailable")
        return

    gen_ms = (time.perf_counter() - t0) * 1000.0
    if r.status_code == 503:
        _set_job_failed(speech_id, "TTS service busy")
        return
    if r.status_code != 200:
        detail = "Generation failed"
        try:
            b = r.json()
            if isinstance(b, dict) and isinstance(b.get("detail"), str):
                detail = b["detail"]
        except Exception:
            pass
        _set_job_failed(speech_id, detail)
        return

    # Confirm speech wasn't deleted while synthesizing
    with _db_lock:
        c = _conn()
        try:
            still_there = c.execute("SELECT id FROM speeches WHERE id = ?", (speech_id,)).fetchone()
        finally:
            c.close()
    if not still_there:
        return

    audio_filename = f"{speech_id}.wav"
    audio_path = speeches_dir / audio_filename
    audio_path.write_bytes(r.content)

    try:
        dur_sec = float(r.headers.get("x-tts-audio-sec") or 0.0)
    except ValueError:
        dur_sec = 0.0
    if dur_sec <= 0:
        dur_sec = _wav_duration_sec(audio_path)

    try:
        rtf_hdr = float(r.headers.get("x-tts-rtf") or 0.0)
        if 0.5 < rtf_hdr < 25.0:
            _meta_cache["avg_rtf"] = round(float(_meta_cache.get("avg_rtf", 6.0)) * 0.6 + rtf_hdr * 0.4, 3)
    except ValueError:
        pass
    try:
        norm_hdr = float(r.headers.get("x-tts-norm-ms") or 0.0)
        if 100.0 < norm_hdr < 15000.0:
            _meta_cache["avg_norm_ms"] = round(float(_meta_cache.get("avg_norm_ms", 4000.0)) * 0.6 + norm_hdr * 0.4, 1)
    except ValueError:
        pass

    now = _now_iso()
    with _db_lock:
        c = _conn()
        try:
            c.execute(
                """
                UPDATE speeches
                SET status = 'ready',
                    audio_filename = ?,
                    duration_sec = ?,
                    generation_ms = ?,
                    error_message = ''
                WHERE id = ?
                """,
                (audio_filename, dur_sec, gen_ms, speech_id),
            )
            c.execute("UPDATE personas SET updated_at = ? WHERE id = ?", (now, persona_id))
            c.commit()
        finally:
            c.close()
    logger.info("Async speech ready id=%s dur=%.2fs total=%.0fms", speech_id, dur_sec, gen_ms)


async def _job_worker_loop(q: asyncio.Queue[str]) -> None:
    while True:
        speech_id = await q.get()
        try:
            await _process_speech_job(speech_id)
        except Exception:
            logger.exception("Unhandled error in doTongue job worker for %s", speech_id)
            _set_job_failed(speech_id, "Generation failed")
        finally:
            q.task_done()


def _ensure_worker() -> asyncio.Queue[str]:
    global _job_queue, _worker_task
    loop = asyncio.get_running_loop()
    if _job_queue is None:
        _job_queue = asyncio.Queue()
    if _worker_task is None or _worker_task.done():
        _worker_task = loop.create_task(_job_worker_loop(_job_queue))
    return _job_queue


@router.get("/meta")
async def get_meta(_user: User = Depends(get_current_user)):
    base, headers = _tts_config()
    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            r = await client.get(f"{base}/v1/audio/stats", headers=headers)
            if r.status_code == 200:
                data = r.json()
                _meta_cache["avg_rtf"] = float(data.get("avg_rtf", _meta_cache["avg_rtf"]))
                _meta_cache["avg_ttfa_ms"] = float(data.get("avg_ttfa_ms", _meta_cache["avg_ttfa_ms"]))
                _meta_cache["avg_norm_ms"] = float(data.get("avg_norm_ms", _meta_cache["avg_norm_ms"]))
                if isinstance(data.get("model"), str) and data["model"].strip():
                    _meta_cache["model"] = data["model"].strip()
    except Exception:
        logger.debug("TTS stats fetch fell back to cached defaults")

    return {
        "model": str(_meta_cache["model"]),
        "avg_rtf": round(float(_meta_cache["avg_rtf"]), 3),
        "avg_ttfa_ms": round(float(_meta_cache["avg_ttfa_ms"]), 1),
        "avg_norm_ms": round(float(_meta_cache["avg_norm_ms"]), 1),
        "max_clip_sec": 10,
        "supported_formats": SUPPORTED_FORMATS,
        "max_file_mb": 25,
    }


@router.get("/personas")
def list_personas(user: User = Depends(get_current_user)):
    owner = str(user.id)
    with _db_lock:
        c = _conn()
        try:
            rows = c.execute(
                """
                SELECT p.*,
                       COUNT(s.id) AS speech_count,
                       MAX(s.created_at) AS last_speech_at
                FROM personas p
                LEFT JOIN speeches s ON s.persona_id = p.id
                WHERE p.owner_user_id = ?
                GROUP BY p.id
                ORDER BY COALESCE(MAX(s.created_at), p.updated_at) DESC
                """,
                (owner,),
            ).fetchall()
            return [_persona_dict(r, r["speech_count"], r["last_speech_at"]) for r in rows]
        finally:
            c.close()


@router.post("/personas", status_code=201)
async def create_persona(
    name: str = Form(...),
    transcript: str = Form(...),
    style_tag: Optional[str] = Form(default=None),
    file: UploadFile = File(...),
    user: User = Depends(get_current_user),
):
    clean_name = name.strip()
    if not clean_name:
        raise HTTPException(status_code=400, detail="Persona name is required.")
    if len(clean_name) > 80:
        raise HTTPException(status_code=400, detail="Persona name is too long.")
    clean_transcript = transcript.strip()
    if len(clean_transcript) < 4:
        raise HTTPException(status_code=400, detail="Transcript required")
    if len(clean_transcript) > 1000:
        raise HTTPException(status_code=400, detail="Transcript is too long.")
    clean_tag = style_tag.strip()[:32] if style_tag and style_tag.strip() else None

    raw = await file.read()
    if not raw:
        raise HTTPException(status_code=400, detail="Uploaded audio file is empty.")
    if len(raw) > MAX_FILE_BYTES:
        raise HTTPException(status_code=400, detail="File exceeds 25 MB limit.")

    ext = _detect_ext(raw, file.filename or "audio.wav")
    persona_id = str(uuid.uuid4())
    remote_voice_id = f"dt_{uuid.uuid4().hex[:10]}"
    base, headers = _tts_config()
    _, samples_dir, _, _ = _storage_dirs()

    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(connect=5.0, read=60.0, write=30.0, pool=10.0)) as client:
            r = await client.post(
                f"{base}/v1/audio/voices",
                headers=headers,
                data={
                    "voice_id": remote_voice_id,
                    "ref_text": clean_transcript,
                    "emotion_tag": clean_tag or "neutral",
                },
                files={
                    "file": (
                        f"{remote_voice_id}{ext}",
                        raw,
                        CONTENT_TYPE_MAP.get(ext, "application/octet-stream"),
                    )
                },
            )
    except Exception as exc:
        logger.warning("Remote voice registration connection error: %s", exc)
        raise HTTPException(status_code=503, detail="Voice service unavailable") from exc

    if r.status_code != 200:
        detail = "Voice upload failed"
        try:
            body = r.json()
            if isinstance(body, dict) and isinstance(body.get("detail"), str):
                detail = body["detail"]
        except Exception:
            pass
        raise HTTPException(status_code=400 if r.status_code == 400 else 502, detail=detail)

    remote_meta = r.json()
    duration_sec = float(remote_meta.get("duration_sec") or 0.0)

    sample_filename = f"{persona_id}.wav"
    sample_path = samples_dir / sample_filename
    saved_normalized = False
    try:
        async with httpx.AsyncClient(timeout=30.0) as client:
            rs = await client.get(f"{base}/v1/audio/voices/{remote_voice_id}/sample", headers=headers)
            if rs.status_code == 200 and rs.content[:4] == b"RIFF":
                sample_path.write_bytes(rs.content)
                saved_normalized = True
    except Exception:
        logger.debug("Falling back to raw upload bytes for local sample cache")

    if not saved_normalized:
        sample_filename = f"{persona_id}{ext}"
        sample_path = samples_dir / sample_filename
        sample_path.write_bytes(raw)
    elif duration_sec <= 0:
        duration_sec = _wav_duration_sec(sample_path)

    now = _now_iso()
    owner = str(user.id)
    with _db_lock:
        c = _conn()
        try:
            c.execute(
                """
                INSERT INTO personas
                  (id, owner_user_id, remote_voice_id, name, style_tag, transcript, sample_filename, sample_duration_sec, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (persona_id, owner, remote_voice_id, clean_name, clean_tag, clean_transcript, sample_filename, duration_sec, now, now),
            )
            c.commit()
            row = c.execute("SELECT * FROM personas WHERE id = ?", (persona_id,)).fetchone()
            return _persona_dict(row, 0, now)
        finally:
            c.close()


@router.patch("/personas/{persona_id}")
async def update_persona(persona_id: str, body: PersonaPatch, user: User = Depends(get_current_user)):
    owner = str(user.id)
    _, samples_dir, _, _ = _storage_dirs()
    transcript_changed = False
    remote_voice_id = ""
    next_transcript = ""
    sample_path: Optional[Path] = None
    next_tag: Optional[str] = None

    with _db_lock:
        c = _conn()
        try:
            row = c.execute(
                "SELECT * FROM personas WHERE id = ? AND owner_user_id = ?",
                (persona_id, owner),
            ).fetchone()
            if not row:
                raise HTTPException(status_code=404, detail="Persona not found.")

            next_name = body.name.strip() if body.name is not None else row["name"]
            if not next_name:
                raise HTTPException(status_code=400, detail="Persona name cannot be empty.")
            next_tag = (
                (body.style_tag.strip()[:32] or None)
                if body.style_tag is not None
                else row["style_tag"]
            )
            cur_transcript = (row["transcript"] or "") if "transcript" in row.keys() else ""
            if body.transcript is not None:
                next_transcript = body.transcript.strip()
                if len(next_transcript) < 4:
                    raise HTTPException(status_code=400, detail="Transcript required")
                transcript_changed = next_transcript != cur_transcript
            else:
                next_transcript = cur_transcript

            remote_voice_id = row["remote_voice_id"]
            sample_path = samples_dir / row["sample_filename"]
            now = _now_iso()
            c.execute(
                "UPDATE personas SET name = ?, style_tag = ?, transcript = ?, updated_at = ? WHERE id = ?",
                (next_name, next_tag, next_transcript, now, persona_id),
            )
            c.commit()
            updated = c.execute(
                """
                SELECT p.*, COUNT(s.id) AS speech_count, MAX(s.created_at) AS last_speech_at
                FROM personas p LEFT JOIN speeches s ON s.persona_id = p.id
                WHERE p.id = ? GROUP BY p.id
                """,
                (persona_id,),
            ).fetchone()
            result = _persona_dict(updated, updated["speech_count"], updated["last_speech_at"])
        finally:
            c.close()

    if transcript_changed and remote_voice_id:
        base, headers = _tts_config()
        try:
            async with httpx.AsyncClient(timeout=httpx.Timeout(connect=5.0, read=60.0, write=15.0, pool=10.0)) as client:
                r = await client.patch(
                    f"{base}/v1/audio/voices/{remote_voice_id}",
                    headers=headers,
                    json={"ref_text": next_transcript},
                )
                if r.status_code == 404 and sample_path is not None:
                    await _reupload_remote_voice(
                        client, base, headers, remote_voice_id, sample_path, next_tag, next_transcript
                    )
        except Exception as exc:
            logger.warning("Remote transcript sync skipped for %s: %s", remote_voice_id, exc)

    return result


@router.delete("/personas/{persona_id}")
async def delete_persona(persona_id: str, user: User = Depends(get_current_user)):
    owner = str(user.id)
    _, samples_dir, speeches_dir, _ = _storage_dirs()

    with _db_lock:
        c = _conn()
        try:
            row = c.execute(
                "SELECT * FROM personas WHERE id = ? AND owner_user_id = ?",
                (persona_id, owner),
            ).fetchone()
            if not row:
                raise HTTPException(status_code=404, detail="Persona not found.")
            speech_rows = c.execute(
                "SELECT audio_filename FROM speeches WHERE persona_id = ?",
                (persona_id,),
            ).fetchall()
            remote_voice_id = row["remote_voice_id"]
            sample_filename = row["sample_filename"]
            c.execute("DELETE FROM personas WHERE id = ?", (persona_id,))
            c.commit()
        finally:
            c.close()

    base, headers = _tts_config()
    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            await client.delete(f"{base}/v1/audio/voices/{remote_voice_id}", headers=headers)
    except Exception:
        logger.debug("Remote voice delete skipped for %s", remote_voice_id)

    for fp in [samples_dir / sample_filename, *(speeches_dir / sr["audio_filename"] for sr in speech_rows if sr["audio_filename"])]:
        try:
            if fp.exists():
                fp.unlink()
        except Exception:
            pass

    return {"status": "deleted", "id": persona_id}


@router.get("/personas/{persona_id}/sample")
def get_persona_sample(persona_id: str, request: Request, user: User = Depends(get_current_user)):
    owner = str(user.id)
    _, samples_dir, _, _ = _storage_dirs()
    with _db_lock:
        c = _conn()
        try:
            row = c.execute(
                "SELECT sample_filename FROM personas WHERE id = ? AND owner_user_id = ?",
                (persona_id, owner),
            ).fetchone()
        finally:
            c.close()
    if not row:
        raise HTTPException(status_code=404, detail="Persona not found.")
    fp = (samples_dir / row["sample_filename"]).resolve()
    if not str(fp).startswith(str(samples_dir.resolve()) + os.sep):
        raise HTTPException(status_code=403, detail="Forbidden")
    ext = fp.suffix.lower()
    mt = CONTENT_TYPE_MAP.get(ext) or mimetypes.guess_type(str(fp))[0] or "audio/wav"
    return _serve_audio_with_range(fp, request, mt)


@router.get("/personas/{persona_id}/speeches")
def list_speeches(persona_id: str, user: User = Depends(get_current_user)):
    owner = str(user.id)
    with _db_lock:
        c = _conn()
        try:
            p = c.execute(
                "SELECT id FROM personas WHERE id = ? AND owner_user_id = ?",
                (persona_id, owner),
            ).fetchone()
            if not p:
                raise HTTPException(status_code=404, detail="Persona not found.")
            rows = c.execute(
                "SELECT * FROM speeches WHERE persona_id = ? AND owner_user_id = ? ORDER BY created_at DESC",
                (persona_id, owner),
            ).fetchall()
            return [_speech_dict(r) for r in rows]
        finally:
            c.close()


@router.post("/personas/{persona_id}/speeches", status_code=202)
async def create_speech(persona_id: str, body: SpeechCreate, user: User = Depends(get_current_user)):
    owner = str(user.id)
    text = body.text.strip()
    if not text:
        raise HTTPException(status_code=400, detail="Text is required.")

    with _db_lock:
        c = _conn()
        try:
            prow = c.execute(
                "SELECT id, transcript FROM personas WHERE id = ? AND owner_user_id = ?",
                (persona_id, owner),
            ).fetchone()
            if not prow:
                raise HTTPException(status_code=404, detail="Persona not found.")
            transcript = (prow["transcript"] or "").strip() if "transcript" in prow.keys() else ""
            if len(transcript) < 4:
                raise HTTPException(status_code=422, detail="Add a transcript for this persona first")

            speech_id = str(uuid.uuid4())
            title = (body.title.strip()[:80] if body.title and body.title.strip() else _auto_title(text))
            est_total_sec = _estimate_total_sec(text, body.language)
            now = _now_iso()
            c.execute(
                """
                INSERT INTO speeches
                  (id, owner_user_id, persona_id, title, input_text, language, speed,
                   audio_filename, duration_sec, generation_ms, status, error_message,
                   est_total_sec, started_at, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, '', 0.0, 0.0, 'queued', '', ?, NULL, ?)
                """,
                (speech_id, owner, persona_id, title, text, body.language, float(body.speed), est_total_sec, now),
            )
            c.commit()
            row = c.execute("SELECT * FROM speeches WHERE id = ?", (speech_id,)).fetchone()
            result = _speech_dict(row)
        finally:
            c.close()

    q = _ensure_worker()
    await q.put(speech_id)
    return result


@router.get("/speeches/{speech_id}")
def get_speech(speech_id: str, user: User = Depends(get_current_user)):
    owner = str(user.id)
    with _db_lock:
        c = _conn()
        try:
            row = c.execute(
                "SELECT * FROM speeches WHERE id = ? AND owner_user_id = ?",
                (speech_id, owner),
            ).fetchone()
            if not row:
                raise HTTPException(status_code=404, detail="Speech not found.")
            return _speech_dict(row)
        finally:
            c.close()


@router.post("/speeches/{speech_id}/retry", status_code=202)
async def retry_speech(speech_id: str, user: User = Depends(get_current_user)):
    owner = str(user.id)
    with _db_lock:
        c = _conn()
        try:
            row = c.execute(
                """
                SELECT s.*, p.transcript AS persona_transcript
                FROM speeches s
                JOIN personas p ON p.id = s.persona_id
                WHERE s.id = ? AND s.owner_user_id = ?
                """,
                (speech_id, owner),
            ).fetchone()
            if not row:
                raise HTTPException(status_code=404, detail="Speech not found.")
            if row["status"] != "failed":
                raise HTTPException(status_code=409, detail="Only failed speeches can be retried.")
            if len((row["persona_transcript"] or "").strip()) < 4:
                raise HTTPException(status_code=422, detail="Add a transcript for this persona first")
            est_total_sec = _estimate_total_sec(row["input_text"], row["language"])
            c.execute(
                """
                UPDATE speeches
                SET status = 'queued', error_message = '', started_at = NULL, est_total_sec = ?
                WHERE id = ?
                """,
                (est_total_sec, speech_id),
            )
            c.commit()
            updated = c.execute("SELECT * FROM speeches WHERE id = ?", (speech_id,)).fetchone()
            result = _speech_dict(updated)
        finally:
            c.close()

    q = _ensure_worker()
    await q.put(speech_id)
    return result


@router.get("/speeches/{speech_id}/audio")
def get_speech_audio(
    speech_id: str,
    request: Request,
    download: int = Query(default=0),
    user: User = Depends(get_current_user),
):
    owner = str(user.id)
    _, _, speeches_dir, _ = _storage_dirs()
    with _db_lock:
        c = _conn()
        try:
            row = c.execute(
                """
                SELECT s.audio_filename, s.status, s.title, p.name AS persona_name
                FROM speeches s
                JOIN personas p ON p.id = s.persona_id
                WHERE s.id = ? AND s.owner_user_id = ?
                """,
                (speech_id, owner),
            ).fetchone()
        finally:
            c.close()
    if not row or row["status"] != "ready" or not row["audio_filename"]:
        raise HTTPException(status_code=404, detail="Speech audio not ready.")

    fp = (speeches_dir / row["audio_filename"]).resolve()
    if not str(fp).startswith(str(speeches_dir.resolve()) + os.sep):
        raise HTTPException(status_code=403, detail="Forbidden")

    dl_name = None
    if download:
        dl_name = f"{_safe_filename(row['persona_name'], 'persona')}-{_safe_filename(row['title'], 'speech')}.wav"
    return _serve_audio_with_range(fp, request, "audio/wav", download_name=dl_name)


@router.patch("/speeches/{speech_id}")
def update_speech(speech_id: str, body: SpeechPatch, user: User = Depends(get_current_user)):
    owner = str(user.id)
    title = body.title.strip()
    if not title:
        raise HTTPException(status_code=400, detail="Title cannot be empty.")
    with _db_lock:
        c = _conn()
        try:
            row = c.execute(
                "SELECT * FROM speeches WHERE id = ? AND owner_user_id = ?",
                (speech_id, owner),
            ).fetchone()
            if not row:
                raise HTTPException(status_code=404, detail="Speech not found.")
            c.execute("UPDATE speeches SET title = ? WHERE id = ?", (title[:80], speech_id))
            c.commit()
            updated = c.execute("SELECT * FROM speeches WHERE id = ?", (speech_id,)).fetchone()
            return _speech_dict(updated)
        finally:
            c.close()


@router.delete("/speeches/{speech_id}")
def delete_speech(speech_id: str, user: User = Depends(get_current_user)):
    owner = str(user.id)
    _, _, speeches_dir, _ = _storage_dirs()
    with _db_lock:
        c = _conn()
        try:
            row = c.execute(
                "SELECT audio_filename FROM speeches WHERE id = ? AND owner_user_id = ?",
                (speech_id, owner),
            ).fetchone()
            if not row:
                raise HTTPException(status_code=404, detail="Speech not found.")
            filename = row["audio_filename"]
            c.execute("DELETE FROM speeches WHERE id = ?", (speech_id,))
            c.commit()
        finally:
            c.close()

    if filename:
        fp = speeches_dir / filename
        try:
            if fp.exists():
                fp.unlink()
        except Exception:
            pass
    return {"status": "deleted", "id": speech_id}
