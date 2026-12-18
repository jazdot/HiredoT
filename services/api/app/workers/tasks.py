"""ARQ background worker tasks and cron schedules."""
from datetime import UTC, datetime
from arq import cron
from arq.connections import RedisSettings
from sqlalchemy import select

from app.core.config import get_settings
from app.core.database import get_session_factory
from app.ingestion.ats_bridge_client import AtsBridgeClient
from app.ingestion.deduplicator import IncomingJobPayload, upsert_canonical_job
from app.ingestion.jobspy_adapter import ScrapeRequest, run_jobspy_ingestion
from app.ingestion.liveness import dispatch_first_mover_alerts, sweep_stale_live_jobs
from app.models.jobs import Company, IngestionRun


async def task_poll_ats_watchlists(ctx: dict) -> dict:
    """Tier-1 zero-token direct ATS polling via ats-bridge."""
    factory = get_session_factory()
    bridge = AtsBridgeClient()
    async with factory() as db:
        companies = (
            await db.execute(
                select(Company).where(
                    Company.ats_provider.is_not(None),
                    Company.watchlist_count > 0,
                )
            )
        ).scalars().all()
        run = IngestionRun(
            source_type="ats_watchlist_poll",
            query_params_json={"companies": [c.slug for c in companies]},
            started_at=datetime.now(UTC),
            status="running",
        )
        db.add(run)
        await db.flush()
        total_found = 0
        total_new = 0
        total_deduped = 0
        errors: list[str] = []

        for comp in companies:
            if not comp.domain and not comp.ats_board_token:
                continue
            careers_url = f"https://{comp.domain}/careers" if comp.domain else ""
            try:
                scan_res = await bridge.scan_company(
                    name=comp.name,
                    careers_url=careers_url,
                    provider=comp.ats_provider,
                    board_token=comp.ats_board_token,
                )
                if scan_res.get("error"):
                    errors.append(f"{comp.slug}: {scan_res['error']}")
                    continue
                for j in scan_res.get("jobs", []):
                    total_found += 1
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
                        total_new += 1
                    elif res.deduped:
                        total_deduped += 1
            except Exception as exc:
                errors.append(f"{comp.slug}: {exc}")

        run.finished_at = datetime.now(UTC)
        run.jobs_found = total_found
        run.jobs_new = total_new
        run.jobs_deduped = total_deduped
        run.errors_json = errors
        run.status = "completed_with_errors" if errors else "completed"
        await db.commit()
        await dispatch_first_mover_alerts(db)
        return {"found": total_found, "new": total_new, "deduped": total_deduped, "errors": errors}


async def task_scrape_jobspy_boards(
    ctx: dict,
    search_term: str = "software engineer",
    location: str = "",
    site_names: list[str] | None = None,
) -> dict:
    factory = get_session_factory()
    async with factory() as db:
        outcome = await run_jobspy_ingestion(
            db,
            ScrapeRequest(
                site_names=site_names or ["indeed", "linkedin"],
                search_term=search_term,
                location=location,
                results_wanted=20,
                hours_old=24,
            ),
        )
        await dispatch_first_mover_alerts(db)
        return {
            "run_id": outcome.run_id,
            "found": outcome.jobs_found,
            "new": outcome.jobs_new,
            "deduped": outcome.jobs_deduped,
            "errors": outcome.errors,
            "warnings": outcome.warnings,
        }


async def task_sweep_liveness(ctx: dict) -> dict:
    factory = get_session_factory()
    async with factory() as db:
        return await sweep_stale_live_jobs(db)


class WorkerSettings:
    functions = [task_poll_ats_watchlists, task_scrape_jobspy_boards, task_sweep_liveness]
    cron_jobs = [
        cron(task_poll_ats_watchlists, minute={0, 30}),
        cron(task_sweep_liveness, minute=15, hour={2, 8, 14, 20}),
    ]
    redis_settings = RedisSettings.from_dsn(get_settings().redis_url)
