"""Two-Sided Employer Lite Portal: Verified Domain, Direct Job Post, ATS Sync, and On-Time SLA Badge."""
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.database import get_db
from app.core.ssrf import validate_public_http_url
from app.core.security import require_roles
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
    user: User = Depends(require_roles("employer", "admin")),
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
    user: User = Depends(require_roles("employer", "admin")),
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
    user: User = Depends(require_roles("employer", "admin")),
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
    user: User = Depends(require_roles("employer", "admin")),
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
    user: User = Depends(require_roles("employer", "admin")),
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
