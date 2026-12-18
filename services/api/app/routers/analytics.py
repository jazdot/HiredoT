"""Funnel Velocity, Rejection Pattern Diagnostics, and Momentum Analytics."""
from collections import Counter
from datetime import UTC, datetime, timedelta
from statistics import median

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.security import get_current_user, require_candidate_or_admin
from app.models.auth import User
from app.models.jobs import CanonicalJob
from app.models.pipeline import Application, JobEvaluation, Task
from app.schemas.crm import APPLICATION_STAGES

router = APIRouter(prefix="/api/v1/analytics", tags=["analytics"])


@router.get("/overview")
async def get_analytics_overview(
    user: User = Depends(require_candidate_or_admin),
    db: AsyncSession = Depends(get_db),
) -> dict:
    now = datetime.now(UTC)
    apps = (
        await db.execute(select(Application).where(Application.user_id == user.id))
    ).scalars().all()
    evals = {
        ev.canonical_job_id: ev
        for ev in (
            await db.execute(select(JobEvaluation).where(JobEvaluation.user_id == user.id))
        ).scalars().all()
    }
    job_ids = [a.canonical_job_id for a in apps]
    jobs = (
        {
            j.id: j
            for j in (
                await db.execute(select(CanonicalJob).where(CanonicalJob.id.in_(job_ids)))
            ).scalars().all()
        }
        if job_ids
        else {}
    )

    stage_counts = {s: 0 for s in APPLICATION_STAGES}
    response_hours: list[float] = []
    by_channel: dict[str, dict[str, int]] = {}
    by_ats: dict[str, dict[str, int]] = {}
    by_score_band: dict[str, dict[str, int]] = {
        "4.0-5.0": {"total": 0, "progressed": 0},
        "3.0-3.9": {"total": 0, "progressed": 0},
        "<3.0": {"total": 0, "progressed": 0},
    }
    gap_counter: Counter[str] = Counter()

    for app in apps:
        stage_counts[app.stage] = stage_counts.get(app.stage, 0) + 1
        progressed = app.stage in ("assessment", "interview", "offer")

        if app.applied_at and app.first_response_at and app.first_response_at >= app.applied_at:
            response_hours.append((app.first_response_at - app.applied_at).total_seconds() / 3600.0)

        ch = app.source_channel or "feed"
        by_channel.setdefault(ch, {"total": 0, "progressed": 0})
        by_channel[ch]["total"] += 1
        if progressed:
            by_channel[ch]["progressed"] += 1

        job = jobs.get(app.canonical_job_id)
        ats = (job.trust_flags_json or {}).get("ats_provider", "aggregator") if job else "unknown"
        by_ats.setdefault(ats, {"total": 0, "progressed": 0})
        by_ats[ats]["total"] += 1
        if progressed:
            by_ats[ats]["progressed"] += 1

        ev = evals.get(app.canonical_job_id)
        if ev:
            sc = float(ev.overall_score)
            band = "4.0-5.0" if sc >= 4.0 else ("3.0-3.9" if sc >= 3.0 else "<3.0")
            by_score_band[band]["total"] += 1
            if progressed:
                by_score_band[band]["progressed"] += 1

            if app.stage in ("rejected", "ghosted"):
                for item in (ev.blocks_json or {}).get("req_match_gaps", []):
                    if item.get("gap_severity") in ("moderate", "major"):
                        gap_counter[item.get("requirement", "Unspecified gap")] += 1

    tasks = (
        await db.execute(select(Task).where(Task.user_id == user.id, Task.completed_at.is_not(None)))
    ).scalars().all()
    active_days = {
        a.created_at.date() for a in apps
    } | {t.completed_at.date() for t in tasks if t.completed_at}

    streak = 0
    cursor = now.date()
    while cursor in active_days:
        streak += 1
        cursor = cursor - timedelta(days=1)

    return {
        "total_applications": len(apps),
        "stage_counts": stage_counts,
        "median_response_hours": round(median(response_hours), 1) if response_hours else None,
        "conversion_by_channel": by_channel,
        "conversion_by_ats": by_ats,
        "conversion_by_score_band": by_score_band,
        "top_rejection_gaps": [{"requirement": k, "count": v} for k, v in gap_counter.most_common(8)],
        "daily_streak_days": streak,
    }
