"""Job Discovery Feed, Capture, Liveness Check, Saved Searches, and Ingestion Telemetry."""
from datetime import UTC, datetime, timedelta
import time
from uuid import UUID, uuid4
from fastapi.responses import JSONResponse

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.database import get_db
from app.core.security import ACCESS_COOKIE_NAME, decode_access_token, get_current_user, require_scopes
from app.ingestion.ats_bridge_client import AtsBridgeClient
from app.ingestion.deduplicator import IncomingJobPayload, upsert_canonical_job
from app.ingestion.jobspy_adapter import ScrapeRequest, run_jobspy_ingestion
from app.ingestion.liveness import check_and_update_job_liveness, dispatch_first_mover_alerts
from app.models.auth import User
from app.ai.llm_router import generate_embedding, generate_embeddings_batch
from app.ai.calibration import build_job_embedding_text
from app.ai.pipeline import _profile_to_text
from app.models.jobs import CanonicalJob, Company, CompanyWatchlist, IngestionRun
from app.models.profile import CandidateProfile
from app.models.pipeline import Application, ApplicationEvent, JobEvaluation, SavedSearch
from app.schemas.jobs import (
    CanonicalJobOut,
    CompanySummaryOut,
    IngestionRunOut,
    JobCaptureRequest,
    JobCaptureResponse,
    JobFeedResponse,
    JobSourceOut,
    AtsScanTriggerRequest,
    JobSpyTriggerRequest,
    SavedSearchCreate,
    SavedSearchOut,
)

router = APIRouter(prefix="/api/v1/jobs", tags=["jobs"])
K_ANONYMITY_MIN_SAMPLES = 5


async def _optional_user(request: Request, db: AsyncSession) -> User | None:
    auth_header = request.headers.get("Authorization", "")
    token = None
    if auth_header.lower().startswith("bearer "):
        token = auth_header[7:].strip()
    elif ACCESS_COOKIE_NAME in request.cookies:
        token = request.cookies[ACCESS_COOKIE_NAME]
    if not token:
        return None
    try:
        payload = decode_access_token(token)
        return await db.get(User, UUID(payload["sub"]))
    except Exception:
        return None


def _human_age(dt: datetime, now: datetime) -> str:
    mins = max(1, int((now - dt).total_seconds() // 60))
    if mins < 60:
        return f"{mins}m ago"
    hours = mins // 60
    if hours < 24:
        return f"{hours}h ago"
    return f"{hours // 24}d ago"


def serialize_job(
    job: CanonicalJob,
    now: datetime | None = None,
    eval_score: float | None = None,
    app_stage: str | None = None,
) -> CanonicalJobOut:
    now = now or datetime.now(UTC)
    comp = job.company
    # Enforce k-anonymity (n >= 5) before surfacing public company response speed
    med_hours = (
        comp.median_response_hours
        if comp.response_sample_count >= K_ANONYMITY_MIN_SAMPLES
        else None
    )
    comp_out = CompanySummaryOut(
        id=comp.id,
        slug=comp.slug,
        name=comp.name,
        domain=comp.domain,
        ats_provider=comp.ats_provider,
        logo_url=comp.logo_url,
        is_verified_employer=comp.is_verified_employer,
        on_time_sla_badge=comp.on_time_sla_badge,
        median_response_hours=med_hours,
        response_sample_count=comp.response_sample_count,
        repost_churn_rate=comp.repost_churn_rate,
    )

    is_fresh = job.status == "live" and (now - job.first_seen_at) <= timedelta(hours=2)
    pills: list[str] = []
    if is_fresh:
        pills.append("Fresh · <2h")
    if job.status == "live":
        pills.append(f"Live · verified {_human_age(job.last_verified_live_at, now)}")
    else:
        pills.append(job.status.capitalize())
    flags = job.trust_flags_json or {}
    if job.is_employer_direct or comp.on_time_sla_badge:
        pills.append("Verified On-Time" if comp.on_time_sla_badge else "Direct Employer")
    elif flags.get("has_direct_ats"):
        raw_prov = (flags.get("ats_provider") or comp.ats_provider or "").strip()
        if raw_prov and raw_prov.lower() not in ("ats", "ats_direct", "direct"):
            pills.append(f"Direct ATS ({raw_prov.title()})")
        else:
            pills.append("Direct ATS")
    if job.repost_count_90d > 0:
        pills.append(f"Reposted {job.repost_count_90d}x in 90d")
    if med_hours is not None:
        days = max(1, round(med_hours / 24))
        pills.append(f"Replies in ~{days}d (n={comp.response_sample_count})")

    return CanonicalJobOut(
        id=job.id,
        company_id=job.company_id,
        company=comp_out,
        direct_apply_url=job.direct_apply_url,
        title=job.title,
        title_normalized=job.title_normalized,
        location_raw=job.location_raw,
        location_country=job.location_country,
        work_mode=job.work_mode,
        min_exp_years=job.min_exp_years,
        max_exp_years=job.max_exp_years,
        salary_min=job.salary_min,
        salary_max=job.salary_max,
        salary_currency=job.salary_currency,
        description_raw=job.description_raw,
        status=job.status,
        first_seen_at=job.first_seen_at,
        last_verified_live_at=job.last_verified_live_at,
        repost_count_90d=job.repost_count_90d,
        trust_flags_json=flags,
        is_employer_direct=job.is_employer_direct,
        is_fresh_2h=is_fresh,
        trust_pills=pills,
        sources=[JobSourceOut.model_validate(s) for s in (job.sources or [])],
        user_eval_score=eval_score,
        user_application_stage=app_stage,
    )


@router.get("", response_model=JobFeedResponse)
async def list_jobs(
    request: Request,
    q: str | None = None,
    fresh_2h: bool = False,
    work_mode: str | None = None,
    country: str | None = None,
    status_filter: str = Query(default="live", alias="status"),
    ats_direct_only: bool = False,
    verified_employer_only: bool = False,
    watchlist_only: bool = False,
    strong_fit_only: bool = False,
    apply_deal_breakers: bool = True,
    limit: int = Query(default=25, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    db: AsyncSession = Depends(get_db),
) -> JobFeedResponse:
    now = datetime.now(UTC)
    stmt = (
        select(CanonicalJob)
        .join(Company, CanonicalJob.company_id == Company.id)
        .options(selectinload(CanonicalJob.company), selectinload(CanonicalJob.sources))
    )
    count_stmt = select(func.count(CanonicalJob.id)).join(
        Company, CanonicalJob.company_id == Company.id
    )

    conditions = []
    if status_filter and status_filter != "all":
        conditions.append(CanonicalJob.status == status_filter)
    if fresh_2h:
        conditions.append(CanonicalJob.first_seen_at >= now - timedelta(hours=2))
    if work_mode:
        conditions.append(CanonicalJob.work_mode == work_mode)
    if country:
        conditions.append(func.lower(CanonicalJob.location_country) == country.strip().lower())
    if verified_employer_only:
        conditions.append(Company.is_verified_employer.is_(True))
    if ats_direct_only:
        conditions.append(CanonicalJob.trust_flags_json["has_direct_ats"].as_boolean().is_(True))
    if q and q.strip():
        pat = f"%{q.strip()}%"
        conditions.append(
            or_(
                CanonicalJob.title.ilike(pat),
                CanonicalJob.description_raw.ilike(pat),
                Company.name.ilike(pat),
            )
        )

    user = await _optional_user(request, db)
    watch_ids: set[UUID] = set()
    if user:
        watch_ids = set(
            (await db.execute(select(CompanyWatchlist.company_id).where(CompanyWatchlist.user_id == user.id))).scalars().all()
        )
        if apply_deal_breakers:
            prof = (await db.execute(select(CandidateProfile).where(CandidateProfile.user_id == user.id))).scalar_one_or_none()
            if prof:
                db_rules = prof.deal_breakers_json or {}
                excl_kws = [str(k).strip() for k in (db_rules.get("exclude_keywords") or prof.exclude_keywords or []) if str(k).strip()]
                for kw in excl_kws[:8]:
                    pat_kw = f"%{kw}%"
                    conditions.append(~CanonicalJob.title.ilike(pat_kw))
                    conditions.append(~CanonicalJob.description_raw.ilike(pat_kw))
                if db_rules.get("exclude_agencies"):
                    for ag in ("staffing agency", "recruiting agency", "talent agency"):
                        conditions.append(~CanonicalJob.description_raw.ilike(f"%{ag}%"))
                if prof.min_salary:
                    conditions.append(or_(CanonicalJob.salary_max.is_(None), CanonicalJob.salary_max >= prof.min_salary))

    if watchlist_only:
        if not watch_ids:
            return JobFeedResponse(items=[], total=0, limit=limit, offset=offset)
        conditions.append(CanonicalJob.company_id.in_(watch_ids))

    if strong_fit_only and user:
        strong_ids = (
            await db.execute(
                select(JobEvaluation.canonical_job_id).where(
                    JobEvaluation.user_id == user.id,
                    JobEvaluation.overall_score >= 4.0,
                )
            )
        ).scalars().all()
        if strong_ids:
            conditions.append(CanonicalJob.id.in_(strong_ids))
        else:
            return JobFeedResponse(items=[], total=0, limit=limit, offset=offset)

    if conditions:
        stmt = stmt.where(*conditions)
        count_stmt = count_stmt.where(*conditions)

    total = (await db.execute(count_stmt)).scalar_one()
    jobs = (
        await db.execute(
            stmt.order_by(CanonicalJob.first_seen_at.desc()).offset(offset).limit(limit)
        )
    ).scalars().all()

    eval_map: dict[UUID, float] = {}
    app_map: dict[UUID, str] = {}
    if user and jobs:
        job_ids = [j.id for j in jobs]
        eval_rows = (
            await db.execute(
                select(JobEvaluation.canonical_job_id, JobEvaluation.overall_score).where(
                    JobEvaluation.user_id == user.id,
                    JobEvaluation.canonical_job_id.in_(job_ids),
                )
            )
        ).all()
        eval_map = {jid: float(score) for jid, score in eval_rows}
        app_rows = (
            await db.execute(
                select(Application.canonical_job_id, Application.stage).where(
                    Application.user_id == user.id,
                    Application.canonical_job_id.in_(job_ids),
                )
            )
        ).all()
        app_map = {jid: stg for jid, stg in app_rows}

    return JobFeedResponse(
        items=[
            (lambda dto: (dto.trust_pills.append("Watchlisted") if j.company_id in watch_ids and "Watchlisted" not in dto.trust_pills else None) or dto)(
                serialize_job(j, now=now, eval_score=eval_map.get(j.id), app_stage=app_map.get(j.id))
            )
            for j in jobs
        ],
        total=total,
        limit=limit,
        offset=offset,
    )


@router.get("/saved-searches", response_model=list[SavedSearchOut])
async def list_saved_searches(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[SavedSearchOut]:
    rows = (
        await db.execute(
            select(SavedSearch)
            .where(SavedSearch.user_id == user.id)
            .order_by(SavedSearch.created_at.desc())
        )
    ).scalars().all()
    return [SavedSearchOut.model_validate(r) for r in rows]


@router.post("/saved-searches", response_model=SavedSearchOut, status_code=status.HTTP_201_CREATED)
async def create_saved_search(
    payload: SavedSearchCreate,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> SavedSearchOut:
    row = SavedSearch(
        user_id=user.id,
        name=payload.name.strip(),
        filters_json=payload.filters_json,
        alert_enabled=payload.alert_enabled,
        alert_channels=payload.alert_channels,
    )
    db.add(row)
    await db.commit()
    await db.refresh(row)
    return SavedSearchOut.model_validate(row)


@router.delete("/saved-searches/{search_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_saved_search(
    search_id: UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> None:
    row = (
        await db.execute(
            select(SavedSearch).where(SavedSearch.id == search_id, SavedSearch.user_id == user.id)
        )
    ).scalar_one_or_none()
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Saved search not found")
    await db.delete(row)
    await db.commit()


@router.get("/ingestion-runs", response_model=list[IngestionRunOut])
async def list_ingestion_runs(
    limit: int = Query(default=20, ge=1, le=100),
    _user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[IngestionRunOut]:
    rows = (
        await db.execute(
            select(IngestionRun).order_by(IngestionRun.started_at.desc()).limit(limit)
        )
    ).scalars().all()
    return [IngestionRunOut.model_validate(r) for r in rows]



@router.post("/ingest/ats")
async def trigger_ats_scan(
    payload: AtsScanTriggerRequest,
    _user: User = Depends(require_scopes("jobs:write")),
    db: AsyncSession = Depends(get_db),
) -> dict:
    from app.ingestion.ats_bridge_client import AtsBridgeClient
    now = datetime.now(UTC)
    run = IngestionRun(
        source_type="ats_direct_scan",
        query_params_json={"companies": [c.model_dump() for c in payload.companies]},
        started_at=now,
        status="running",
    )
    db.add(run)
    await db.flush()

    bridge = AtsBridgeClient()
    found = 0
    new_count = 0
    deduped = 0
    errors: list[str] = []

    for comp in payload.companies:
        try:
            scan_res = await bridge.scan_company(
                name=comp.name,
                careers_url=comp.careers_url,
                provider=comp.provider,
                board_token=comp.board_token,
                limit=comp.limit,
            )
            if scan_res.get("error"):
                errors.append(f"{comp.name}: {scan_res['error']}")
                continue
            for j in scan_res.get("jobs", []):
                url = j.get("url") or j.get("raw_url") or ""
                title = j.get("title") or ""
                if not url or not title:
                    continue
                found += 1
                res = await upsert_canonical_job(
                    db,
                    IncomingJobPayload(
                        title=title,
                        company_name=j.get("company") or comp.name,
                        source_url=url,
                        source_type="ats_direct",
                        description_raw=j.get("description") or title,
                        location_raw=j.get("location") or None,
                        work_mode=j.get("workplace_type") or "onsite",
                        external_id=j.get("external_id"),
                        ats_provider=scan_res.get("provider") or comp.provider,
                    ),
                    bridge=bridge,
                )
                if res.created:
                    new_count += 1
                elif res.deduped:
                    deduped += 1
        except Exception as exc:
            errors.append(f"{comp.name}: {exc}")

    run.finished_at = datetime.now(UTC)
    run.jobs_found = found
    run.jobs_new = new_count
    run.jobs_deduped = deduped
    run.errors_json = errors
    run.status = "completed_with_errors" if errors else "completed"
    await db.commit()
    alerts = await dispatch_first_mover_alerts(db)
    return {
        "run_id": str(run.id),
        "jobs_found": found,
        "jobs_new": new_count,
        "jobs_deduped": deduped,
        "errors": errors,
        "alerts_dispatched": alerts,
    }


@router.post("/ingest/jobspy")
async def trigger_jobspy_scrape(
    payload: JobSpyTriggerRequest,
    _user: User = Depends(require_scopes("jobs:write")),
    db: AsyncSession = Depends(get_db),
) -> dict:
    outcome = await run_jobspy_ingestion(
        db,
        ScrapeRequest(
            site_names=payload.site_names,
            search_term=payload.search_term,
            location=payload.location,
            country_indeed=payload.country_indeed,
            results_wanted=payload.results_wanted,
            hours_old=payload.hours_old,
            is_remote=payload.is_remote,
        ),
    )
    alerts = await dispatch_first_mover_alerts(db)
    return {
        "run_id": outcome.run_id,
        "jobs_found": outcome.jobs_found,
        "jobs_new": outcome.jobs_new,
        "jobs_deduped": outcome.jobs_deduped,
        "errors": outcome.errors,
        "warnings": outcome.warnings,
        "alerts_dispatched": alerts,
    }


@router.get("/tasks/{task_id}")
async def get_job_task_status(
    task_id: str,
    user: User = Depends(get_current_user),
) -> dict:
    from app.workers.tasks import get_ai_task_state

    state = await get_ai_task_state(task_id)
    if not state or state.get("user_id") != str(user.id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Job task not found")
    end_ts = state.get("finished_at") or time.time()
    return {
        "task_id": task_id,
        "status": state.get("status", "queued"),
        "stage": state.get("stage", ""),
        "elapsed_ms": max(0, int((end_ts - state.get("started_at", end_ts)) * 1000)),
        "result": state.get("result"),
        "error": state.get("error"),
    }


@router.post("/re-embed")
async def reembed_jobs_and_profile(
    limit: int = Query(default=100, ge=1, le=500),
    async_mode: bool = Query(default=False),
    user: User = Depends(require_scopes("jobs:write")),
    db: AsyncSession = Depends(get_db),
):
    from app.workers.tasks import enqueue_ai_task, run_reembed_for_user, set_ai_task_state

    if async_mode:
        task_id = str(uuid4())
        await set_ai_task_state(
            task_id,
            {
                "task_id": task_id,
                "user_id": str(user.id),
                "status": "queued",
                "stage": f"Queued re-embed (limit={limit})...",
                "started_at": time.time(),
            },
        )
        await enqueue_ai_task("task_reembed_jobs", task_id, str(user.id), limit)
        return JSONResponse(
            status_code=status.HTTP_202_ACCEPTED,
            content={
                "task_id": task_id,
                "status": "queued",
                "stage": f"Queued re-embed (limit={limit})...",
                "poll_url": f"/api/v1/jobs/tasks/{task_id}",
            },
        )
    return await run_reembed_for_user(db, user.id, limit=limit)


@router.post("/capture", response_model=JobCaptureResponse, status_code=status.HTTP_201_CREATED)
async def capture_job(
    payload: JobCaptureRequest,
    user: User = Depends(require_scopes("jobs:write")),
    db: AsyncSession = Depends(get_db),
) -> JobCaptureResponse:
    job_emb = await generate_embedding(
        db, user.id, build_job_embedding_text(payload.title, payload.work_mode, payload.location_raw, payload.description_raw)
    )
    res = await upsert_canonical_job(
        db,
        IncomingJobPayload(
            title=payload.title,
            company_name=payload.company_name,
            source_url=payload.source_url,
            source_type=payload.source_type,
            description_raw=payload.description_raw or payload.title,
            location_raw=payload.location_raw,
            location_country=payload.location_country,
            work_mode=payload.work_mode,
            salary_min=payload.salary_min,
            salary_max=payload.salary_max,
            salary_currency=payload.salary_currency,
            external_id=payload.external_id,
            ats_provider=payload.ats_provider,
            embedding=job_emb,
        ),
    )

    app_id: UUID | None = None
    if payload.save_to_pipeline:
        existing_app = (
            await db.execute(
                select(Application).where(
                    Application.user_id == user.id,
                    Application.canonical_job_id == res.canonical_job.id,
                )
            )
        ).scalar_one_or_none()
        if existing_app:
            app_id = existing_app.id
        else:
            app_rec = Application(
                user_id=user.id,
                canonical_job_id=res.canonical_job.id,
                company_id=res.canonical_job.company_id,
                stage="saved",
                source_channel=payload.source_type,
            )
            db.add(app_rec)
            await db.flush()
            db.add(
                ApplicationEvent(
                    application_id=app_rec.id,
                    from_stage=None,
                    to_stage="saved",
                    trigger="extension" if payload.source_type == "extension" else "manual",
                )
            )
            app_id = app_rec.id

    await db.commit()
    await dispatch_first_mover_alerts(db)

    refreshed = (
        await db.execute(
            select(CanonicalJob)
            .where(CanonicalJob.id == res.canonical_job.id)
            .options(selectinload(CanonicalJob.company), selectinload(CanonicalJob.sources))
        )
    ).scalar_one()

    return JobCaptureResponse(
        job=serialize_job(refreshed),
        created=res.created,
        deduped=res.deduped,
        reposted=res.reposted,
        application_id=app_id,
    )


@router.get("/{job_id}", response_model=CanonicalJobOut)
async def get_job_detail(
    job_id: UUID,
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> CanonicalJobOut:
    job = (
        await db.execute(
            select(CanonicalJob)
            .where(CanonicalJob.id == job_id)
            .options(selectinload(CanonicalJob.company), selectinload(CanonicalJob.sources))
        )
    ).scalar_one_or_none()
    if not job:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Job not found")
    user = await _optional_user(request, db)
    eval_score = None
    app_stage = None
    if user:
        ev = (
            await db.execute(
                select(JobEvaluation).where(
                    JobEvaluation.user_id == user.id,
                    JobEvaluation.canonical_job_id == job.id,
                )
            )
        ).scalar_one_or_none()
        if ev:
            eval_score = float(ev.overall_score)
        ap = (
            await db.execute(
                select(Application).where(
                    Application.user_id == user.id,
                    Application.canonical_job_id == job.id,
                )
            )
        ).scalar_one_or_none()
        if ap:
            app_stage = ap.stage
    return serialize_job(job, eval_score=eval_score, app_stage=app_stage)


@router.post("/{job_id}/liveness-check")
async def check_job_liveness(
    job_id: UUID,
    _user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    job = await db.get(CanonicalJob, job_id)
    if not job:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Job not found")
    verdict = await check_and_update_job_liveness(db, job, bridge=AtsBridgeClient())
    await db.commit()
    return {"job_id": str(job.id), "status": job.status, "verdict": verdict}
