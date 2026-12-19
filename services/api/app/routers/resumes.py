"""Stage-3 Fact-Checked Resume Tailoring & Typst ATS-Safe PDF Compilation endpoints (sync + async ARQ)."""
from pathlib import Path
import time
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import FileResponse, JSONResponse
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.security import get_current_user, require_scopes, require_candidate_or_admin, require_candidate_scopes
from app.models.auth import User
from app.models.jobs import CanonicalJob
from app.models.pipeline import TailoredResume
from app.pdf.typst_compiler import SparseProfileError, tailor_and_verify_resume
from app.schemas.ai import TailoredResumeOut, TailorResumeRequest
from app.workers.tasks import get_ai_task_state, enqueue_ai_task, set_ai_task_state

router = APIRouter(prefix="/api/v1/resumes", tags=["resumes"])


@router.get("", response_model=list[TailoredResumeOut])
async def list_resumes(
    user: User = Depends(require_candidate_scopes("resumes:read")),
    db: AsyncSession = Depends(get_db),
) -> list[TailoredResumeOut]:
    rows = (
        await db.execute(
            select(TailoredResume)
            .where(TailoredResume.user_id == user.id)
            .order_by(TailoredResume.created_at.desc())
        )
    ).scalars().all()
    return [TailoredResumeOut.model_validate(r) for r in rows]


@router.post("/tailor", response_model=TailoredResumeOut, status_code=status.HTTP_201_CREATED)
async def tailor_resume(
    payload: TailorResumeRequest,
    async_mode: bool = Query(default=False),
    user: User = Depends(require_candidate_scopes("resumes:write")),
    db: AsyncSession = Depends(get_db),
):
    job = None
    if payload.canonical_job_id:
        job = await db.get(CanonicalJob, payload.canonical_job_id)
        if not job:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Job not found")

    if async_mode:
        task_id = str(uuid4())
        await set_ai_task_state(
            task_id,
            {
                "task_id": task_id,
                "user_id": str(user.id),
                "job_id": str(job.id) if job else None,
                "status": "queued",
                "stage": "Queued for local LLM slot...",
                "started_at": time.time(),
            },
        )
        await enqueue_ai_task(
            "task_tailor_resume",
            task_id,
            str(user.id),
            str(payload.canonical_job_id) if payload.canonical_job_id else None,
            str(payload.application_id) if payload.application_id else None,
            payload.custom_content,
            payload.use_deep,
        )
        return JSONResponse(
            status_code=status.HTTP_202_ACCEPTED,
            content={
                "task_id": task_id,
                "status": "queued",
                "stage": "Queued for local LLM slot...",
                "poll_url": f"/api/v1/resumes/tasks/{task_id}",
            },
        )

    try:
        resume = await tailor_and_verify_resume(
            db,
            user_id=user.id,
            job=job,
            application_id=payload.application_id,
            custom_content=payload.custom_content,
            use_deep=payload.use_deep,
        )
    except SparseProfileError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    return TailoredResumeOut.model_validate(resume)


@router.get("/tasks/{task_id}")
async def get_tailor_task_status(
    task_id: str,
    user: User = Depends(require_candidate_or_admin),
) -> dict:
    state = await get_ai_task_state(task_id)
    if not state or state.get("user_id") != str(user.id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Tailor task not found")
    end_ts = state.get("finished_at") or time.time()
    elapsed_ms = max(0, int((end_ts - state.get("started_at", end_ts)) * 1000))
    return {
        "task_id": task_id,
        "status": state.get("status", "queued"),
        "stage": state.get("stage", ""),
        "elapsed_ms": elapsed_ms,
        "resume": state.get("resume"),
        "error": state.get("error"),
    }


@router.get("/{resume_id}", response_model=TailoredResumeOut)
async def get_resume(
    resume_id: UUID,
    user: User = Depends(require_candidate_scopes("resumes:read")),
    db: AsyncSession = Depends(get_db),
) -> TailoredResumeOut:
    resume = (
        await db.execute(
            select(TailoredResume).where(
                TailoredResume.id == resume_id, TailoredResume.user_id == user.id
            )
        )
    ).scalar_one_or_none()
    if not resume:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Resume not found")
    return TailoredResumeOut.model_validate(resume)


@router.get("/{resume_id}/pdf")
async def download_resume_pdf(
    resume_id: UUID,
    user: User = Depends(require_candidate_scopes("resumes:read")),
    db: AsyncSession = Depends(get_db),
) -> FileResponse:
    resume = (
        await db.execute(
            select(TailoredResume).where(
                TailoredResume.id == resume_id, TailoredResume.user_id == user.id
            )
        )
    ).scalar_one_or_none()
    if not resume:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Resume not found")
    if not resume.fact_check_passed or not resume.pdf_storage_path:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="PDF export blocked: resume failed deterministic fact verification gate",
        )
    path = Path(resume.pdf_storage_path)
    if not path.exists():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Compiled PDF missing")
    return FileResponse(
        path=str(path),
        media_type="application/pdf",
        filename=f"HiredoT-Resume-v{resume.version}.pdf",
    )
