"""Stage-3 Fact-Checked Resume Tailoring & Typst ATS-Safe PDF Compilation endpoints."""
from pathlib import Path
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import FileResponse
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.security import require_scopes
from app.models.auth import User
from app.models.jobs import CanonicalJob
from app.models.pipeline import TailoredResume
from app.pdf.typst_compiler import tailor_and_verify_resume
from app.schemas.ai import TailoredResumeOut, TailorResumeRequest

router = APIRouter(prefix="/api/v1/resumes", tags=["resumes"])


@router.get("", response_model=list[TailoredResumeOut])
async def list_resumes(
    user: User = Depends(require_scopes("resumes:read")),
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
    user: User = Depends(require_scopes("resumes:write")),
    db: AsyncSession = Depends(get_db),
) -> TailoredResumeOut:
    job = None
    if payload.canonical_job_id:
        job = await db.get(CanonicalJob, payload.canonical_job_id)
        if not job:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Job not found")
    try:
        resume = await tailor_and_verify_resume(
            db,
            user_id=user.id,
            job=job,
            application_id=payload.application_id,
            custom_content=payload.custom_content,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    return TailoredResumeOut.model_validate(resume)


@router.get("/{resume_id}", response_model=TailoredResumeOut)
async def get_resume(
    resume_id: UUID,
    user: User = Depends(require_scopes("resumes:read")),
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
    user: User = Depends(require_scopes("resumes:read")),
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
