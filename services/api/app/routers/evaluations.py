"""8-Block Evaluation and Gambit Mode draft endpoints (sync + async ARQ execution)."""
import time
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import JSONResponse, StreamingResponse
from app.ai.sse_eval import stream_evaluation_sse
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.pipeline import evaluate_job_for_user, generate_draft_answers_for_evaluation, generate_gambit_pitch
from app.core.database import get_db
from app.core.security import get_current_user, require_scopes, require_candidate_or_admin, require_candidate_scopes
from app.models.auth import User
from app.models.jobs import CanonicalJob, Company
from app.models.pipeline import JobEvaluation
from app.schemas.ai import EvaluateJobRequest, GambitPitchRequest, GenerateDraftAnswersRequest, JobEvaluationOut
from app.workers.tasks import get_ai_task_state, enqueue_ai_task, set_ai_task_state

router = APIRouter(prefix="/api/v1/evaluations", tags=["evaluations"])


@router.get("", response_model=list[JobEvaluationOut])
async def list_evaluations(
    user: User = Depends(require_candidate_or_admin),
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
    async_mode: bool = Query(default=False),
    user: User = Depends(require_candidate_scopes("evaluations:write")),
    db: AsyncSession = Depends(get_db),
):
    company = await db.get(Company, payload.company_id)
    if not company:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Company not found")
    if async_mode:
        task_id = str(uuid4())
        await set_ai_task_state(
            task_id,
            {
                "task_id": task_id,
                "user_id": str(user.id),
                "company_id": str(company.id),
                "status": "queued",
                "stage": "Queued for Gambit outreach pitch...",
                "started_at": time.time(),
            },
        )
        await enqueue_ai_task(
            "task_gambit_pitch",
            task_id,
            str(user.id),
            str(company.id),
            payload.signals_text,
            payload.use_deep,
        )
        return JSONResponse(
            status_code=status.HTTP_202_ACCEPTED,
            content={
                "task_id": task_id,
                "status": "queued",
                "stage": "Queued for Gambit outreach pitch...",
                "poll_url": f"/api/v1/evaluations/tasks/{task_id}",
            },
        )
    return await generate_gambit_pitch(
        db,
        user_id=user.id,
        company=company,
        signals_text=payload.signals_text,
        use_deep=payload.use_deep,
    )


@router.get("/tasks/{task_id}")
async def get_evaluation_task_status(
    task_id: str,
    user: User = Depends(require_candidate_or_admin),
) -> dict:
    state = await get_ai_task_state(task_id)
    if not state or state.get("user_id") != str(user.id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Evaluation task not found")
    end_ts = state.get("finished_at") or time.time()
    elapsed_ms = max(0, int((end_ts - state.get("started_at", end_ts)) * 1000))
    return {
        "task_id": task_id,
        "status": state.get("status", "queued"),
        "stage": state.get("stage", ""),
        "elapsed_ms": elapsed_ms,
        "evaluation": state.get("evaluation"),
        "pitch": state.get("pitch"),
        "error": state.get("error"),
    }


@router.get("/{job_id}", response_model=JobEvaluationOut)
async def get_evaluation(
    job_id: UUID,
    user: User = Depends(require_candidate_or_admin),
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
    async_mode: bool = Query(default=False),
    user: User = Depends(require_candidate_scopes("evaluations:write")),
    db: AsyncSession = Depends(get_db),
):
    job = await db.get(CanonicalJob, job_id)
    if not job:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Job not found")
    req = payload or EvaluateJobRequest()

    if async_mode:
        task_id = str(uuid4())
        await set_ai_task_state(
            task_id,
            {
                "task_id": task_id,
                "user_id": str(user.id),
                "job_id": str(job.id),
                "status": "queued",
                "stage": "Queued for local LLM slot...",
                "started_at": time.time(),
            },
        )
        await enqueue_ai_task(
            "task_evaluate_job",
            task_id,
            str(user.id),
            str(job.id),
            req.force_override,
            req.override_reason,
            req.force_draft,
            req.use_deep,
        )
        return JSONResponse(
            status_code=status.HTTP_202_ACCEPTED,
            content={
                "task_id": task_id,
                "status": "queued",
                "stage": "Queued for local LLM slot...",
                "poll_url": f"/api/v1/evaluations/tasks/{task_id}",
            },
        )

    ev = await evaluate_job_for_user(
        db,
        user_id=user.id,
        job=job,
        force_override=req.force_override,
        override_reason=req.override_reason,
        force_draft=req.force_draft,
        use_deep=req.use_deep,
    )
    return JobEvaluationOut.model_validate(ev)


@router.post("/{evaluation_id}/draft-answers", response_model=JobEvaluationOut)
async def create_draft_answers(
    evaluation_id: UUID,
    payload: GenerateDraftAnswersRequest | None = None,
    async_mode: bool = Query(default=False),
    user: User = Depends(require_candidate_scopes("evaluations:write")),
    db: AsyncSession = Depends(get_db),
):
    ev = (
        await db.execute(
            select(JobEvaluation).where(
                JobEvaluation.id == evaluation_id,
                JobEvaluation.user_id == user.id,
            )
        )
    ).scalar_one_or_none()
    if not ev:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Evaluation not found")
    req = payload or GenerateDraftAnswersRequest()

    if async_mode:
        task_id = str(uuid4())
        await set_ai_task_state(
            task_id,
            {
                "task_id": task_id,
                "user_id": str(user.id),
                "evaluation_id": str(ev.id),
                "status": "queued",
                "stage": "Queued for Block H draft generation...",
                "started_at": time.time(),
            },
        )
        await enqueue_ai_task(
            "task_generate_draft_answers",
            task_id,
            str(user.id),
            str(ev.id),
            req.use_deep,
        )
        return JSONResponse(
            status_code=status.HTTP_202_ACCEPTED,
            content={
                "task_id": task_id,
                "status": "queued",
                "stage": "Queued for Block H draft generation...",
                "poll_url": f"/api/v1/evaluations/tasks/{task_id}",
            },
        )

    updated = await generate_draft_answers_for_evaluation(
        db,
        user_id=user.id,
        eval_id=ev.id,
        use_deep=req.use_deep,
    )
    return JobEvaluationOut.model_validate(updated)


@router.get("/{job_id}/stream")
async def stream_evaluation(
    job_id: UUID,
    request: Request,
    user: User = Depends(require_candidate_scopes("evaluations:write")),
    db: AsyncSession = Depends(get_db),
):
    job = await db.get(CanonicalJob, job_id)
    if not job:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Job not found")
    return StreamingResponse(
        stream_evaluation_sse(db, user_id=user.id, job=job, request=request),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
