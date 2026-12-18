"""Real-time job liveness sweeper and First-Mover saved search alert matcher."""
from datetime import UTC, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.ingestion.ats_bridge_client import AtsBridgeClient
from app.models.jobs import CanonicalJob, IngestionRun
from app.models.pipeline import Notification, SavedSearch


async def check_and_update_job_liveness(
    db: AsyncSession,
    job: CanonicalJob,
    bridge: AtsBridgeClient | None = None,
) -> dict:
    bridge = bridge or AtsBridgeClient()
    verdict = await bridge.check_liveness(job.direct_apply_url, expected_title=job.title)
    now = datetime.now(UTC)
    result = verdict.get("result", "inconclusive")
    if result == "expired":
        job.status = "expired"
    elif result == "active":
        job.status = "live"
        job.last_verified_live_at = now
    flags = dict(job.trust_flags_json or {})
    flags["last_liveness_verdict"] = verdict
    flags["last_liveness_checked_at"] = now.isoformat()
    job.trust_flags_json = flags
    await db.flush()
    return verdict


async def ensure_fresh_liveness(
    db: AsyncSession,
    job: CanonicalJob,
    max_age_hours: int = 6,
    bridge: AtsBridgeClient | None = None,
) -> dict | None:
    now = datetime.now(UTC)
    if job.last_verified_live_at and (now - job.last_verified_live_at) < timedelta(hours=max_age_hours):
        return None
    try:
        return await check_and_update_job_liveness(db, job, bridge=bridge)
    except Exception as exc:
        return {"result": "inconclusive", "code": "bridge_error", "reason": str(exc)}


async def sweep_stale_live_jobs(
    db: AsyncSession,
    stale_hours: int = 48,
    limit: int = 100,
    bridge: AtsBridgeClient | None = None,
) -> dict:
    now = datetime.now(UTC)
    cutoff = now - timedelta(hours=stale_hours)
    stmt = (
        select(CanonicalJob)
        .where(CanonicalJob.status == "live", CanonicalJob.last_verified_live_at < cutoff)
        .limit(limit)
    )
    jobs = (await db.execute(stmt)).scalars().all()
    run = IngestionRun(
        source_type="liveness_sweeper",
        query_params_json={"stale_hours": stale_hours, "checked": len(jobs)},
        started_at=now,
        status="running",
    )
    db.add(run)
    expired = 0
    errors: list[str] = []
    for job in jobs:
        try:
            verdict = await check_and_update_job_liveness(db, job, bridge=bridge)
            if verdict.get("result") == "expired":
                expired += 1
        except Exception as exc:
            errors.append(f"{job.id}: {exc}")
    run.finished_at = datetime.now(UTC)
    run.jobs_found = len(jobs)
    run.jobs_expired = expired
    run.errors_json = errors
    run.status = "completed"
    await db.commit()
    return {"checked": len(jobs), "expired": expired, "errors": errors}


async def dispatch_first_mover_alerts(db: AsyncSession) -> int:
    """Create notifications for saved searches matching jobs first seen in the last 2 hours."""
    now = datetime.now(UTC)
    fresh_cutoff = now - timedelta(hours=2)
    fresh_jobs = (
        await db.execute(
            select(CanonicalJob).where(
                CanonicalJob.status == "live",
                CanonicalJob.first_seen_at >= fresh_cutoff,
            )
        )
    ).scalars().all()
    if not fresh_jobs:
        return 0

    searches = (
        await db.execute(select(SavedSearch).where(SavedSearch.alert_enabled.is_(True)))
    ).scalars().all()
    created = 0
    for search in searches:
        filters = search.filters_json or {}
        kw = str(filters.get("q") or "").lower().strip()
        work_mode = filters.get("work_mode")
        country = str(filters.get("country") or "").lower().strip()
        since = search.last_notified_at or fresh_cutoff

        matched = []
        for job in fresh_jobs:
            if job.first_seen_at <= since:
                continue
            if kw and kw not in job.title.lower() and kw not in job.description_raw.lower():
                continue
            if work_mode and job.work_mode != work_mode:
                continue
            if country and (job.location_country or "").lower() != country:
                continue
            matched.append(job)

        if matched:
            db.add(
                Notification(
                    user_id=search.user_id,
                    kind="first_mover_alert",
                    title=f"{len(matched)} fresh <2h {"job" if len(matched) == 1 else "jobs"} match {search.name}",
                    body=", ".join(j.title for j in matched[:3]),
                    payload_json={
                        "saved_search_id": str(search.id),
                        "job_ids": [str(j.id) for j in matched[:10]],
                    },
                )
            )
            search.last_notified_at = now
            created += 1

    if created:
        await db.commit()
    return created
