from uuid import UUID
from app.schemas.crm import EmployerApplicantStageUpdateRequest
"""Two-Sided Employer Lite Portal: Verified Domain, Direct Job Post, ATS Sync, and On-Time SLA Badge."""
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.database import get_db
from app.core.ssrf import validate_public_http_url
from app.core.security import require_roles, require_employer_or_admin
from app.ingestion.ats_bridge_client import AtsBridgeClient
from app.ingestion.deduplicator import IncomingJobPayload, get_or_create_company, upsert_canonical_job
from app.models.auth import User
from app.models.jobs import CanonicalJob, Company
from app.models.observability import EmployerProfile
from app.routers.jobs import serialize_job
from app.schemas.crm import EmployerDirectJobRequest, EmployerSetupRequest
from app.schemas.jobs import CanonicalJobOut

router = APIRouter(prefix="/api/v1/employer", tags=["employer"])


@router.get("/profile")
async def get_employer_profile(
    user: User = Depends(require_employer_or_admin),
    db: AsyncSession = Depends(get_db),
) -> dict:
    ep = (
        await db.execute(select(EmployerProfile).where(EmployerProfile.user_id == user.id))
    ).scalar_one_or_none()
    if not ep:
        return {"configured": False}
    comp = await db.get(Company, ep.company_id)
    return {
        "configured": True,
        "employer_profile_id": str(ep.id),
        "company_id": str(ep.company_id),
        "company_name": comp.name if comp else None,
        "verified_domain": ep.verified_domain,
        "sla_committed_days": ep.sla_committed_days,
        "on_time_sla_badge": comp.on_time_sla_badge if comp else False,
        "ats_provider": comp.ats_provider if comp else None,
        "ats_board_token": comp.ats_board_token if comp else None,
    }


@router.post("/setup")
async def setup_employer_profile(
    payload: EmployerSetupRequest,
    user: User = Depends(require_employer_or_admin),
    db: AsyncSession = Depends(get_db),
) -> dict:
    company = await get_or_create_company(
        db,
        name=payload.company_name,
        domain=payload.domain.strip().lower(),
        ats_provider=payload.ats_provider,
        ats_board_token=payload.ats_board_token,
    )
    company.is_verified_employer = True
    company.on_time_sla_badge = payload.sla_committed_days <= 14

    ep = (
        await db.execute(select(EmployerProfile).where(EmployerProfile.user_id == user.id))
    ).scalar_one_or_none()
    if not ep:
        ep = EmployerProfile(
            user_id=user.id,
            company_id=company.id,
            verified_domain=payload.domain.strip().lower(),
            sla_committed_days=payload.sla_committed_days,
        )
        db.add(ep)
    else:
        ep.company_id = company.id
        ep.verified_domain = payload.domain.strip().lower()
        ep.sla_committed_days = payload.sla_committed_days

    await db.commit()
    await db.refresh(ep)
    return {
        "configured": True,
        "company_id": str(company.id),
        "company_name": company.name,
        "on_time_sla_badge": company.on_time_sla_badge,
        "sla_committed_days": ep.sla_committed_days,
    }


@router.post("/jobs", response_model=CanonicalJobOut, status_code=status.HTTP_201_CREATED)
async def post_employer_job(
    payload: EmployerDirectJobRequest,
    user: User = Depends(require_employer_or_admin),
    db: AsyncSession = Depends(get_db),
) -> CanonicalJobOut:
    ep = (
        await db.execute(select(EmployerProfile).where(EmployerProfile.user_id == user.id))
    ).scalar_one_or_none()
    if not ep:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Complete employer profile setup before posting jobs",
        )
    company = await db.get(Company, ep.company_id)
    res = await upsert_canonical_job(
        db,
        IncomingJobPayload(
            title=payload.title,
            company_name=company.name,
            company_domain=company.domain,
            source_url=payload.direct_apply_url,
            source_type="employer",
            description_raw=payload.description_raw,
            location_raw=payload.location_raw,
            location_country=payload.location_country,
            work_mode=payload.work_mode,
            min_exp_years=payload.min_exp_years,
            max_exp_years=payload.max_exp_years,
            salary_min=payload.salary_min,
            salary_max=payload.salary_max,
            salary_currency=payload.salary_currency,
            is_employer_direct=True,
        ),
    )
    await db.commit()
    job = (
        await db.execute(
            select(CanonicalJob)
            .where(CanonicalJob.id == res.canonical_job.id)
            .options(selectinload(CanonicalJob.company), selectinload(CanonicalJob.sources))
        )
    ).scalar_one()
    return serialize_job(job)


@router.get("/jobs", response_model=list[CanonicalJobOut])
async def list_employer_jobs(
    user: User = Depends(require_employer_or_admin),
    db: AsyncSession = Depends(get_db),
) -> list[CanonicalJobOut]:
    ep = (
        await db.execute(select(EmployerProfile).where(EmployerProfile.user_id == user.id))
    ).scalar_one_or_none()
    if not ep:
        return []
    jobs = (
        await db.execute(
            select(CanonicalJob)
            .where(CanonicalJob.company_id == ep.company_id)
            .options(selectinload(CanonicalJob.company), selectinload(CanonicalJob.sources))
            .order_by(CanonicalJob.first_seen_at.desc())
        )
    ).scalars().all()
    return [serialize_job(j) for j in jobs]


@router.post("/ats-sync")
async def sync_employer_ats(
    careers_url: str,
    user: User = Depends(require_employer_or_admin),
    db: AsyncSession = Depends(get_db),
) -> dict:
    ep = (
        await db.execute(select(EmployerProfile).where(EmployerProfile.user_id == user.id))
    ).scalar_one_or_none()
    if not ep:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Employer profile not configured")
    try:
        validate_public_http_url(careers_url)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"ATS URL blocked: {exc}") from exc
    company = await db.get(Company, ep.company_id)
    bridge = AtsBridgeClient()
    scan = await bridge.scan_company(
        name=company.name,
        careers_url=careers_url,
        provider=company.ats_provider,
        board_token=company.ats_board_token,
    )
    imported = 0
    for j in scan.get("jobs", []):
        await upsert_canonical_job(
            db,
            IncomingJobPayload(
                title=j.get("title") or "Role",
                company_name=company.name,
                company_domain=company.domain,
                source_url=j.get("url") or j.get("raw_url") or "",
                source_type="employer",
                description_raw=j.get("description") or j.get("title") or "",
                location_raw=j.get("location"),
                work_mode=j.get("workplace_type") or "onsite",
                is_employer_direct=True,
                ats_provider=scan.get("provider"),
            ),
            bridge=bridge,
        )
        imported += 1
    await db.commit()
    return {"provider": scan.get("provider"), "imported": imported, "error": scan.get("error")}


@router.get("/applicants")
async def list_employer_applicants(
    user: User = Depends(require_employer_or_admin),
    db: AsyncSession = Depends(get_db),
):
    from datetime import UTC, datetime
    from statistics import median as _median

    from app.models.jobs import CanonicalJob
    from app.models.pipeline import Application
    from app.schemas.crm import EmployerApplicantOut, EmployerApplicantsResponse

    ep = (await db.execute(select(EmployerProfile).where(EmployerProfile.user_id == user.id))).scalar_one_or_none()
    if not ep:
        return EmployerApplicantsResponse(
            total_applicants=0,
            at_risk_count=0,
            responded_count=0,
            sla_committed_days=14,
            items=[],
        )

    rows = (
        await db.execute(
            select(Application, CanonicalJob.title, User.full_name)
            .join(CanonicalJob, Application.canonical_job_id == CanonicalJob.id)
            .join(User, Application.user_id == User.id)
            .where(
                Application.company_id == ep.company_id,
                Application.stage.notin_(("saved", "evaluating", "ready")),
            )
            .order_by(Application.applied_at.desc().nullslast(), Application.created_at.desc())
        )
    ).all()

    now = datetime.now(UTC)
    warn_threshold_hours = max(ep.sla_committed_days * 24.0, 24.0) * 0.75
    items: list[EmployerApplicantOut] = []
    responded_count = 0
    at_risk_count = 0
    for app_row, job_title, candidate_name in rows:
        ref_start = app_row.applied_at or app_row.created_at
        if ref_start.tzinfo is None:
            ref_start = ref_start.replace(tzinfo=UTC)
        ref_end = app_row.first_response_at or now
        if ref_end.tzinfo is None:
            ref_end = ref_end.replace(tzinfo=UTC)
        elapsed_hours = round(max((ref_end - ref_start).total_seconds() / 3600.0, 0.0), 1)
        at_risk = app_row.first_response_at is None and elapsed_hours >= warn_threshold_hours
        if app_row.first_response_at is not None:
            responded_count += 1
        if at_risk:
            at_risk_count += 1
        items.append(
            EmployerApplicantOut(
                application_id=app_row.id,
                canonical_job_id=app_row.canonical_job_id,
                job_title=job_title,
                candidate_name=candidate_name,
                stage=app_row.stage,
                applied_at=app_row.applied_at,
                first_response_at=app_row.first_response_at,
                sla_hours_elapsed=elapsed_hours,
                sla_at_risk=at_risk,
            )
        )

    return EmployerApplicantsResponse(
        total_applicants=len(items),
        at_risk_count=at_risk_count,
        responded_count=responded_count,
        sla_committed_days=ep.sla_committed_days,
        items=items,
    )


@router.patch("/applicants/{application_id}")
async def update_employer_applicant_stage(
    application_id: UUID,
    payload: EmployerApplicantStageUpdateRequest,
    user: User = Depends(require_employer_or_admin),
    db: AsyncSession = Depends(get_db),
):
    from datetime import UTC, datetime
    from statistics import median as _median

    from app.models.jobs import CanonicalJob, Company
    from app.models.pipeline import Application, ApplicationEvent
    from app.schemas.crm import EmployerApplicantOut

    ep = (await db.execute(select(EmployerProfile).where(EmployerProfile.user_id == user.id))).scalar_one_or_none()
    if not ep:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Employer profile not configured")

    row = (
        await db.execute(
            select(Application, CanonicalJob.title, User.full_name)
            .join(CanonicalJob, Application.canonical_job_id == CanonicalJob.id)
            .join(User, Application.user_id == User.id)
            .where(Application.id == application_id, Application.company_id == ep.company_id)
        )
    ).first()
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Applicant not found")

    app_row, job_title, candidate_name = row
    now = datetime.now(UTC)
    from_stage = app_row.stage
    app_row.stage = payload.stage
    if app_row.first_response_at is None and payload.stage != "applied":
        app_row.first_response_at = now
    app_row.silence_days_computed = 0

    db.add(
        ApplicationEvent(
            application_id=app_row.id,
            from_stage=from_stage,
            to_stage=payload.stage,
            trigger="employer_portal",
        )
    )

    # Recompute company responsiveness median when a response timestamp is present
    if app_row.first_response_at is not None:
        comp = await db.get(Company, ep.company_id)
        if comp:
            comp_apps = (
                await db.execute(
                    select(Application).where(
                        Application.company_id == ep.company_id,
                        Application.first_response_at.is_not(None),
                    )
                )
            ).scalars().all()
            deltas: list[float] = []
            for a in comp_apps:
                start = a.applied_at or a.created_at
                end = a.first_response_at
                if start and end:
                    if start.tzinfo is None:
                        start = start.replace(tzinfo=UTC)
                    if end.tzinfo is None:
                        end = end.replace(tzinfo=UTC)
                    deltas.append(max((end - start).total_seconds() / 3600.0, 0.1))
            if deltas:
                comp.response_sample_count = len(deltas)
                comp.median_response_hours = round(_median(deltas), 1)

    await db.commit()
    await db.refresh(app_row)

    ref_start = app_row.applied_at or app_row.created_at
    if ref_start.tzinfo is None:
        ref_start = ref_start.replace(tzinfo=UTC)
    ref_end = app_row.first_response_at or now
    if ref_end.tzinfo is None:
        ref_end = ref_end.replace(tzinfo=UTC)
    elapsed_hours = round(max((ref_end - ref_start).total_seconds() / 3600.0, 0.0), 1)
    warn_threshold_hours = max(ep.sla_committed_days * 24.0, 24.0) * 0.75

    return EmployerApplicantOut(
        application_id=app_row.id,
        canonical_job_id=app_row.canonical_job_id,
        job_title=job_title,
        candidate_name=candidate_name,
        stage=app_row.stage,
        applied_at=app_row.applied_at,
        first_response_at=app_row.first_response_at,
        sla_hours_elapsed=elapsed_hours,
        sla_at_risk=app_row.first_response_at is None and elapsed_hours >= warn_threshold_hours,
    )
