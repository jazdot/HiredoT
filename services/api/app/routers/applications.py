"""Applications Pipeline, Kanban Transitions, Audit Events, and K-Anonymous Responsiveness."""
from datetime import UTC, datetime, timedelta
from statistics import median
from typing import Any, Literal
from pydantic import BaseModel, Field
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.security import require_scopes, require_candidate_scopes
from app.models.auth import User
from app.models.jobs import CanonicalJob, Company
from app.models.pipeline import Application, ApplicationEvent, ApplyIntent, JobEvaluation
from app.schemas.crm import (
    ApplicationCreateRequest,
    ApplicationEventOut,
    ApplicationOut,
    ApplicationUpdateRequest,
)

router = APIRouter(prefix="/api/v1/applications", tags=["applications"])


async def recompute_company_responsiveness(db: AsyncSession, company_id: UUID) -> None:
    """Aggregate anonymized applied_at -> first_response_at deltas across all users."""
    rows = (
        await db.execute(
            select(Application.applied_at, Application.first_response_at).where(
                Application.company_id == company_id,
                Application.applied_at.is_not(None),
                Application.first_response_at.is_not(None),
            )
        )
    ).all()
    deltas = [
        (resp - app).total_seconds() / 3600.0
        for app, resp in rows
        if resp >= app
    ]
    company = await db.get(Company, company_id)
    if company:
        company.response_sample_count = len(deltas)
        company.median_response_hours = round(median(deltas), 1) if deltas else None
        await db.flush()


def compute_silence_days(app: Application, now: datetime | None = None) -> int:
    now = now or datetime.now(UTC)
    if app.stage in ("applied", "assessment", "interview") and app.applied_at and not app.first_response_at:
        return max(0, (now - app.applied_at).days)
    return 0


def _serialize_app(
    app: Application,
    job: CanonicalJob | None,
    comp: Company | None,
    eval_score: float | None,
) -> ApplicationOut:
    return ApplicationOut(
        id=app.id,
        user_id=app.user_id,
        canonical_job_id=app.canonical_job_id,
        company_id=app.company_id,
        stage=app.stage,
        applied_at=app.applied_at,
        first_response_at=app.first_response_at,
        next_followup_at=app.next_followup_at,
        followup_count=app.followup_count,
        source_channel=app.source_channel,
        notes_md=app.notes_md,
        silence_days_computed=compute_silence_days(app),
        created_at=app.created_at,
        updated_at=app.updated_at,
        job_title=job.title if job else None,
        company_name=comp.name if comp else None,
        direct_apply_url=job.direct_apply_url if job else None,
        eval_score=eval_score,
    )


@router.get("", response_model=list[ApplicationOut])
async def list_applications(
    stage: str | None = Query(default=None),
    user: User = Depends(require_candidate_scopes("applications:read")),
    db: AsyncSession = Depends(get_db),
) -> list[ApplicationOut]:
    stmt = select(Application).where(Application.user_id == user.id)
    if stage:
        stmt = stmt.where(Application.stage == stage)
    apps = (await db.execute(stmt.order_by(Application.updated_at.desc()))).scalars().all()
    if not apps:
        return []

    job_ids = list({a.canonical_job_id for a in apps})
    comp_ids = list({a.company_id for a in apps})
    jobs = {
        j.id: j
        for j in (
            await db.execute(select(CanonicalJob).where(CanonicalJob.id.in_(job_ids)))
        ).scalars().all()
    }
    comps = {
        c.id: c
        for c in (
            await db.execute(select(Company).where(Company.id.in_(comp_ids)))
        ).scalars().all()
    }
    evals = {
        jid: float(score)
        for jid, score in (
            await db.execute(
                select(JobEvaluation.canonical_job_id, JobEvaluation.overall_score).where(
                    JobEvaluation.user_id == user.id,
                    JobEvaluation.canonical_job_id.in_(job_ids),
                )
            )
        ).all()
    }
    return [
        _serialize_app(a, jobs.get(a.canonical_job_id), comps.get(a.company_id), evals.get(a.canonical_job_id))
        for a in apps
    ]


@router.post("", response_model=ApplicationOut, status_code=status.HTTP_201_CREATED)
async def create_or_upsert_application(
    payload: ApplicationCreateRequest,
    user: User = Depends(require_candidate_scopes("applications:write")),
    db: AsyncSession = Depends(get_db),
) -> ApplicationOut:
    job = await db.get(CanonicalJob, payload.canonical_job_id)
    if not job:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Job not found")

    existing = (
        await db.execute(
            select(Application).where(
                Application.user_id == user.id,
                Application.canonical_job_id == job.id,
            )
        )
    ).scalar_one_or_none()
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Application already exists in pipeline",
        )

    now = datetime.now(UTC)
    applied_at = payload.applied_at or (now if payload.stage == "applied" else None)
    next_followup = payload.next_followup_at or (
        now + timedelta(days=7) if payload.stage == "applied" else None
    )
    app_rec = Application(
        user_id=user.id,
        canonical_job_id=job.id,
        company_id=job.company_id,
        stage=payload.stage,
        applied_at=applied_at,
        next_followup_at=next_followup,
        source_channel=payload.source_channel,
        notes_md=payload.notes_md,
    )
    app_rec.silence_days_computed = compute_silence_days(app_rec, now)
    db.add(app_rec)
    await db.flush()
    db.add(
        ApplicationEvent(
            application_id=app_rec.id,
            from_stage=None,
            to_stage=payload.stage,
            trigger="manual",
        )
    )
    await db.commit()
    await db.refresh(app_rec)
    comp = await db.get(Company, job.company_id)
    return _serialize_app(app_rec, job, comp, None)




class ApplyIntentCreate(BaseModel):
    canonical_job_id: UUID


class ApplyIntentResolve(BaseModel):
    action: Literal["applied", "skip", "dismiss"]
    feedback: dict[str, Any] = Field(default_factory=dict)


class ApplicationFeedbackRequest(BaseModel):
    feedback_tags: list[str] = Field(default_factory=list)
    note: str = ""
    outcome_reason: str | None = None


@router.post("/apply-intent", status_code=status.HTTP_201_CREATED)
async def record_apply_intent(
    payload: ApplyIntentCreate,
    user: User = Depends(require_candidate_scopes("applications:write")),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    job = await db.get(CanonicalJob, payload.canonical_job_id)
    if not job:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Job not found")
    now = datetime.now(UTC)
    existing = (
        await db.execute(
            select(ApplyIntent).where(
                ApplyIntent.user_id == user.id,
                ApplyIntent.canonical_job_id == job.id,
            )
        )
    ).scalar_one_or_none()
    if existing:
        existing.clicked_at = now
        if existing.status != "confirmed_applied":
            existing.status = "pending"
            existing.resolved_at = None
        intent = existing
    else:
        intent = ApplyIntent(
            user_id=user.id,
            canonical_job_id=job.id,
            clicked_at=now,
            status="pending",
            feedback_json={},
        )
        db.add(intent)
    await db.commit()
    await db.refresh(intent)
    return {
        "intent_id": str(intent.id),
        "canonical_job_id": str(intent.canonical_job_id),
        "status": intent.status,
        "clicked_at": intent.clicked_at.isoformat(),
    }


@router.get("/pending-intents")
async def list_pending_apply_intents(
    user: User = Depends(require_candidate_scopes("applications:read")),
    db: AsyncSession = Depends(get_db),
) -> list[dict[str, Any]]:
    rows = (
        await db.execute(
            select(ApplyIntent, CanonicalJob, Company)
            .join(CanonicalJob, ApplyIntent.canonical_job_id == CanonicalJob.id)
            .join(Company, CanonicalJob.company_id == Company.id)
            .where(
                ApplyIntent.user_id == user.id,
                ApplyIntent.status.in_(("pending", "prompt_skipped")),
            )
            .order_by(ApplyIntent.clicked_at.desc())
            .limit(30)
        )
    ).all()
    return [
        {
            "id": str(intent.id),
            "canonical_job_id": str(job.id),
            "job_title": job.title,
            "company_name": comp.name,
            "location_raw": job.location_raw or job.work_mode,
            "direct_apply_url": job.direct_apply_url,
            "status": intent.status,
            "clicked_at": intent.clicked_at.isoformat(),
            "prompted_at": intent.prompted_at.isoformat() if intent.prompted_at else None,
        }
        for intent, job, comp in rows
    ]


@router.post("/apply-intent/{intent_id}/resolve")
async def resolve_apply_intent(
    intent_id: UUID,
    payload: ApplyIntentResolve,
    user: User = Depends(require_candidate_scopes("applications:write")),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    intent = (
        await db.execute(
            select(ApplyIntent).where(ApplyIntent.id == intent_id, ApplyIntent.user_id == user.id)
        )
    ).scalar_one_or_none()
    if not intent:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Apply intent not found")

    now = datetime.now(UTC)
    if payload.feedback:
        merged_fb = {**(intent.feedback_json or {}), **payload.feedback}
        intent.feedback_json = merged_fb

    if payload.action == "skip":
        intent.status = "prompt_skipped"
        intent.prompted_at = now
        await db.commit()
        return {"id": str(intent.id), "status": intent.status}

    if payload.action == "dismiss":
        intent.status = "dismissed"
        intent.resolved_at = now
        await db.commit()
        return {"id": str(intent.id), "status": intent.status}

    # action == "applied"
    intent.status = "confirmed_applied"
    intent.resolved_at = now
    job = await db.get(CanonicalJob, intent.canonical_job_id)
    if not job:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Job not found")

    note_bits = []
    if payload.feedback.get("channel"):
        note_bits.append(f"Channel: {payload.feedback['channel']}")
    if payload.feedback.get("fit_rating"):
        note_bits.append(f"Fit rating: {payload.feedback['fit_rating']}/5")
    if payload.feedback.get("notes"):
        note_bits.append(str(payload.feedback["notes"]).strip())
    note_line = " | ".join(note_bits)

    app_rec = (
        await db.execute(
            select(Application).where(
                Application.user_id == user.id,
                Application.canonical_job_id == job.id,
            )
        )
    ).scalar_one_or_none()
    if app_rec:
        prev_stage = app_rec.stage
        app_rec.stage = "applied"
        app_rec.applied_at = app_rec.applied_at or now
        app_rec.next_followup_at = app_rec.next_followup_at or (now + timedelta(days=7))
        if note_line:
            app_rec.notes_md = f"{(app_rec.notes_md or '').strip()}\n{note_line}".strip()
        app_rec.silence_days_computed = compute_silence_days(app_rec, now)
        db.add(
            ApplicationEvent(
                application_id=app_rec.id,
                from_stage=prev_stage,
                to_stage="applied",
                trigger="apply_confirm",
            )
        )
    else:
        app_rec = Application(
            user_id=user.id,
            canonical_job_id=job.id,
            company_id=job.company_id,
            stage="applied",
            applied_at=now,
            next_followup_at=now + timedelta(days=7),
            source_channel=str(payload.feedback.get("channel") or "direct_ats")[:32],
            notes_md=note_line or None,
        )
        app_rec.silence_days_computed = 0
        db.add(app_rec)
        await db.flush()
        db.add(
            ApplicationEvent(
                application_id=app_rec.id,
                from_stage=None,
                to_stage="applied",
                trigger="apply_confirm",
            )
        )
    await db.commit()
    await db.refresh(app_rec)
    return {
        "id": str(intent.id),
        "status": intent.status,
        "application_id": str(app_rec.id),
        "stage": app_rec.stage,
    }


@router.patch("/{application_id}/feedback", response_model=ApplicationOut)
async def add_application_feedback(
    application_id: UUID,
    payload: ApplicationFeedbackRequest,
    user: User = Depends(require_candidate_scopes("applications:write")),
    db: AsyncSession = Depends(get_db),
) -> ApplicationOut:
    app_rec = (
        await db.execute(
            select(Application).where(Application.id == application_id, Application.user_id == user.id)
        )
    ).scalar_one_or_none()
    if not app_rec:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Application not found")
    bits = []
    if payload.feedback_tags:
        bits.append("Tags: " + ", ".join(t.strip() for t in payload.feedback_tags if t.strip()))
    if payload.outcome_reason:
        bits.append(f"Reason: {payload.outcome_reason.strip()}")
    if payload.note.strip():
        bits.append(payload.note.strip())
    if bits:
        entry = f"[{datetime.now(UTC).strftime('%Y-%m-%d')}] " + " | ".join(bits)
        app_rec.notes_md = f"{(app_rec.notes_md or '').strip()}\n{entry}".strip()
        db.add(
            ApplicationEvent(
                application_id=app_rec.id,
                from_stage=app_rec.stage,
                to_stage=app_rec.stage,
                trigger="feedback",
            )
        )
    await db.commit()
    await db.refresh(app_rec)
    job = await db.get(CanonicalJob, app_rec.canonical_job_id)
    comp = await db.get(Company, app_rec.company_id)
    return _serialize_app(app_rec, job, comp, None)


@router.patch("/{application_id}", response_model=ApplicationOut)
async def update_application(
    application_id: UUID,
    payload: ApplicationUpdateRequest,
    user: User = Depends(require_candidate_scopes("applications:write")),
    db: AsyncSession = Depends(get_db),
) -> ApplicationOut:
    app_rec = (
        await db.execute(
            select(Application).where(
                Application.id == application_id, Application.user_id == user.id
            )
        )
    ).scalar_one_or_none()
    if not app_rec:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Application not found")

    now = datetime.now(UTC)
    prev_stage = app_rec.stage
    recompute_resp = False

    if payload.stage is not None and payload.stage != prev_stage:
        app_rec.stage = payload.stage
        db.add(
            ApplicationEvent(
                application_id=app_rec.id,
                from_stage=prev_stage,
                to_stage=payload.stage,
                trigger="manual",
            )
        )
        if payload.stage == "applied" and app_rec.applied_at is None:
            app_rec.applied_at = payload.applied_at or now
            if app_rec.next_followup_at is None:
                app_rec.next_followup_at = now + timedelta(days=7)
        if (
            payload.stage in ("assessment", "interview", "offer", "rejected")
            and app_rec.applied_at is not None
            and app_rec.first_response_at is None
        ):
            app_rec.first_response_at = payload.first_response_at or now
            recompute_resp = True

    if payload.applied_at is not None:
        app_rec.applied_at = payload.applied_at
        recompute_resp = True
    if payload.first_response_at is not None:
        app_rec.first_response_at = payload.first_response_at
        recompute_resp = True
    if payload.next_followup_at is not None:
        app_rec.next_followup_at = payload.next_followup_at
    if payload.followup_count is not None:
        app_rec.followup_count = payload.followup_count
    if payload.notes_md is not None:
        app_rec.notes_md = payload.notes_md

    app_rec.silence_days_computed = compute_silence_days(app_rec, now)
    if recompute_resp:
        await recompute_company_responsiveness(db, app_rec.company_id)

    await db.commit()
    await db.refresh(app_rec)
    job = await db.get(CanonicalJob, app_rec.canonical_job_id)
    comp = await db.get(Company, app_rec.company_id)
    return _serialize_app(app_rec, job, comp, None)


@router.get("/{application_id}/events", response_model=list[ApplicationEventOut])
async def list_application_events(
    application_id: UUID,
    user: User = Depends(require_candidate_scopes("applications:read")),
    db: AsyncSession = Depends(get_db),
) -> list[ApplicationEventOut]:
    app_rec = (
        await db.execute(
            select(Application).where(
                Application.id == application_id, Application.user_id == user.id
            )
        )
    ).scalar_one_or_none()
    if not app_rec:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Application not found")
    events = (
        await db.execute(
            select(ApplicationEvent)
            .where(ApplicationEvent.application_id == app_rec.id)
            .order_by(ApplicationEvent.created_at.desc())
        )
    ).scalars().all()
    return [ApplicationEventOut.model_validate(e) for e in events]


@router.delete("/{application_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_application(
    application_id: UUID,
    user: User = Depends(require_candidate_scopes("applications:write")),
    db: AsyncSession = Depends(get_db),
) -> None:
    app_rec = (
        await db.execute(
            select(Application).where(
                Application.id == application_id, Application.user_id == user.id
            )
        )
    ).scalar_one_or_none()
    if not app_rec:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Application not found")
    await db.delete(app_rec)
    await db.commit()
