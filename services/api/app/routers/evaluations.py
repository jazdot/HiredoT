"""8-Block Evaluation and Gambit Mode draft endpoints."""
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.pipeline import evaluate_job_for_user, generate_gambit_pitch
from app.core.database import get_db
from app.core.security import get_current_user, require_scopes
from app.models.auth import User
from app.models.jobs import CanonicalJob, Company
from app.models.pipeline import JobEvaluation
from app.schemas.ai import EvaluateJobRequest, GambitPitchRequest, JobEvaluationOut

router = APIRouter(prefix="/api/v1/evaluations", tags=["evaluations"])


@router.get("", response_model=list[JobEvaluationOut])
async def list_evaluations(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[JobEvaluationOut]:
    rows = (
        await db.execute(
            select(JobEvaluation)
            .where(JobEvaluation.user_id == user.id)
            .order_by(JobEvaluation.updated_at.desc())
        )
    ).scalars().all()
    return [JobEvaluationOut.model_validate(r) for r in rows]


@router.post("/gambit-pitch")
async def create_gambit_pitch(
    payload: GambitPitchRequest,
    user: User = Depends(require_scopes("evaluations:write")),
    db: AsyncSession = Depends(get_db),
) -> dict:
    company = await db.get(Company, payload.company_id)
    if not company:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Company not found")
    return await generate_gambit_pitch(
        db, user_id=user.id, company=company, signals_text=payload.signals_text
    )


@router.get("/{job_id}", response_model=JobEvaluationOut)
async def get_evaluation(
    job_id: UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> JobEvaluationOut:
    row = (
        await db.execute(
            select(JobEvaluation).where(
                JobEvaluation.user_id == user.id,
                JobEvaluation.canonical_job_id == job_id,
            )
        )
    ).scalar_one_or_none()
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Evaluation not found")
    return JobEvaluationOut.model_validate(row)


@router.post("/{job_id}", response_model=JobEvaluationOut)
async def run_evaluation(
    job_id: UUID,
    payload: EvaluateJobRequest | None = None,
    user: User = Depends(require_scopes("evaluations:write")),
    db: AsyncSession = Depends(get_db),
) -> JobEvaluationOut:
    job = await db.get(CanonicalJob, job_id)
    if not job:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Job not found")
    req = payload or EvaluateJobRequest()
    ev = await evaluate_job_for_user(
        db,
        user_id=user.id,
        job=job,
        force_override=req.force_override,
        override_reason=req.override_reason,
        force_draft=req.force_draft,
    )
    return JobEvaluationOut.model_validate(ev)
