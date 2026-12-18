"""Ops Runner Logs and on-demand watchlist ATS scan endpoint."""
from datetime import UTC, datetime, timedelta
from typing import Any

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.security import get_current_user, require_admin
from app.ingestion.ats_bridge_client import AtsBridgeClient
from app.ingestion.deduplicator import IncomingJobPayload, upsert_canonical_job
from app.ingestion.liveness import dispatch_first_mover_alerts
from app.models.auth import User
from app.models.jobs import CanonicalJob, Company, CompanyWatchlist, IngestionRun
from app.models.observability import AiUsageLog
from app.models.pipeline import InboundEmailLog

router = APIRouter(prefix="/api/v1/ops", tags=["ops"])


@router.get("/runner-logs")
async def get_runner_logs(
    limit: int = Query(default=30, ge=5, le=100),
    user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    now = datetime.now(UTC)
    runs = (
        await db.execute(select(IngestionRun).order_by(IngestionRun.started_at.desc()).limit(15))
    ).scalars().all()
    emails = (
        await db.execute(
            select(InboundEmailLog).where(InboundEmailLog.user_id == user.id).order_by(InboundEmailLog.created_at.desc()).limit(8)
        )
    ).scalars().all()
    ai_rows = (
        await db.execute(
            select(AiUsageLog).where(AiUsageLog.user_id == user.id).order_by(AiUsageLog.created_at.desc()).limit(10)
        )
    ).scalars().all()

    logs: list[dict[str, Any]] = []
    for r in runs:
        ts = (r.finished_at or r.started_at).isoformat()
        err_cnt = len(r.errors_json or [])
        logs.append({
            "ts": ts,
            "source": r.source_type,
            "level": "WARN" if err_cnt else "INFO",
            "message": f"run={r.status} found={r.jobs_found} new={r.jobs_new} deduped={r.jobs_deduped} expired={r.jobs_expired} errors={err_cnt}",
            "line": f"[{ts}] [{r.source_type.upper()}] status={r.status} found={r.jobs_found} new={r.jobs_new} deduped={r.jobs_deduped}",
        })
    for e in emails:
        ts = e.created_at.isoformat()
        logs.append({
            "ts": ts,
            "source": "email_sync",
            "level": "INFO",
            "message": f"from={e.sender_email} stage={e.detected_stage or 'unknown'} conf={e.confidence:.2f}",
            "line": f"[{ts}] [EMAIL_SYNC] stage={e.detected_stage or 'none'} conf={e.confidence:.2f} subj={e.subject[:45]}",
        })
    for a in ai_rows:
        ts = a.created_at.isoformat()
        logs.append({
            "ts": ts,
            "source": f"ai:{a.feature}",
            "level": "WARN" if a.status != "success" else "INFO",
            "message": f"model={a.model} ptok={a.prompt_tokens} ctok={a.completion_tokens} latency_ms={a.latency_ms}",
            "line": f"[{ts}] [AI:{a.feature.upper()}] model={a.model} tokens={a.prompt_tokens}+{a.completion_tokens} {a.latency_ms}ms ({a.status})",
        })

    logs.sort(key=lambda x: x["ts"], reverse=True)
    logs = logs[:limit]

    live_jobs = int((await db.execute(select(func.count(CanonicalJob.id)).where(CanonicalJob.status == "live"))).scalar_one() or 0)
    watch_cnt = int(
        (await db.execute(select(func.count(CompanyWatchlist.id)).where(CompanyWatchlist.user_id == user.id))).scalar_one() or 0
    )
    runs_24h = int(
        (
            await db.execute(
                select(func.count(IngestionRun.id)).where(IngestionRun.started_at >= now - timedelta(hours=24))
            )
        ).scalar_one()
        or 0
    )
    return {
        "runner_status": "active",
        "runs_24h": runs_24h,
        "live_jobs": live_jobs,
        "watchlisted_companies": watch_cnt,
        "logs": logs,
    }


@router.post("/scan-now")
async def trigger_watchlist_scan_now(
    user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    now = datetime.now(UTC)
    watch_ids = (
        await db.execute(select(CompanyWatchlist.company_id).where(CompanyWatchlist.user_id == user.id))
    ).scalars().all()
    if watch_ids:
        companies = (
            await db.execute(
                select(Company).where(
                    Company.id.in_(watch_ids),
                    Company.ats_provider.is_not(None),
                    Company.ats_board_token.is_not(None),
                )
            )
        ).scalars().all()
    else:
        companies = (
            await db.execute(
                select(Company)
                .where(Company.ats_provider.is_not(None), Company.ats_board_token.is_not(None))
                .limit(3)
            )
        ).scalars().all()

    run = IngestionRun(
        source_type="ops_manual_scan",
        query_params_json={"companies": [c.slug for c in companies]},
        started_at=now,
        status="running",
    )
    db.add(run)
    await db.flush()

    bridge = AtsBridgeClient()
    found = new_cnt = deduped_cnt = 0
    errors: list[str] = []
    for comp in companies[:5]:
        if not comp.domain and not comp.ats_board_token:
            continue
        try:
            scan_res = await bridge.scan_company(
                name=comp.name,
                careers_url=f"https://{comp.domain}/careers" if comp.domain else "",
                provider=comp.ats_provider,
                board_token=comp.ats_board_token,
                limit=25,
            )
            if scan_res.get("error"):
                errors.append(f"{comp.slug}: {scan_res['error']}")
                continue
            for j in scan_res.get("jobs", []):
                found += 1
                res = await upsert_canonical_job(
                    db,
                    IncomingJobPayload(
                        title=j.get("title") or "Untitled Role",
                        company_name=j.get("company") or comp.name,
                        source_url=j.get("url") or j.get("raw_url") or "",
                        source_type="ats_direct",
                        description_raw=j.get("description") or j.get("title") or "",
                        location_raw=j.get("location"),
                        work_mode=j.get("workplace_type") or "onsite",
                        external_id=j.get("external_id"),
                        ats_provider=scan_res.get("provider") or comp.ats_provider,
                    ),
                    bridge=bridge,
                )
                if res.created:
                    new_cnt += 1
                elif res.deduped:
                    deduped_cnt += 1
        except Exception as exc:
            errors.append(f"{comp.slug}: {exc}")

    run.finished_at = datetime.now(UTC)
    run.jobs_found = found
    run.jobs_new = new_cnt
    run.jobs_deduped = deduped_cnt
    run.errors_json = errors
    run.status = "completed_with_errors" if errors else "completed"
    await db.commit()
    await dispatch_first_mover_alerts(db)
    return {"status": run.status, "jobs_found": found, "jobs_new": new_cnt, "jobs_deduped": deduped_cnt, "errors": errors}
