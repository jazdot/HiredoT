"""Company Dossiers, Watchlists, Contacts, Interviews, Tasks, and Notifications CRM endpoints."""
from datetime import UTC, datetime
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.security import get_current_user, require_candidate_or_admin
from app.models.auth import User
from app.models.jobs import CanonicalJob, Company, CompanyWatchlist
from app.models.pipeline import Application, Contact, Interview, Notification, Task
from app.ai.geo import is_staffing_agency
from app.ai.matching import _role_tokens, compute_canonical_match, extract_profile_skills
from app.ingestion.role_taxonomy import detect_domain_bucket
from app.models.profile import CandidateProfile
from app.routers.jobs import K_ANONYMITY_MIN_SAMPLES, serialize_job
from app.schemas.crm import (
    ContactCreateRequest,
    ContactOut,
    ContactUpdateRequest,
    InterviewCreateRequest,
    InterviewOut,
    InterviewUpdateRequest,
    NotificationOut,
    TaskCreateRequest,
    TaskOut,
    TaskUpdateRequest,
)
from app.schemas.jobs import CompanySummaryOut

router = APIRouter(prefix="/api/v1/crm", tags=["crm"])


def _public_company_summary(comp: Company) -> dict:
    med = (
        comp.median_response_hours
        if comp.response_sample_count >= K_ANONYMITY_MIN_SAMPLES
        else None
    )
    out = CompanySummaryOut(
        id=comp.id,
        slug=comp.slug,
        name=comp.name,
        domain=comp.domain,
        ats_provider=comp.ats_provider,
        logo_url=comp.logo_url,
        is_verified_employer=comp.is_verified_employer,
        on_time_sla_badge=comp.on_time_sla_badge,
        median_response_hours=med,
        response_sample_count=comp.response_sample_count,
        repost_churn_rate=comp.repost_churn_rate,
    ).model_dump()
    out["k_anonymity_met"] = comp.response_sample_count >= K_ANONYMITY_MIN_SAMPLES
    out["watchlist_count"] = comp.watchlist_count
    return out


@router.get("/companies")
async def list_companies(
    q: str | None = None,
    watchlisted_only: bool = False,
    relevant_only: bool = True,
    user: User = Depends(require_candidate_or_admin),
    db: AsyncSession = Depends(get_db),
) -> list[dict]:
    watch_ids = set(
        (
            await db.execute(
                select(CompanyWatchlist.company_id).where(CompanyWatchlist.user_id == user.id)
            )
        ).scalars().all()
    )
    applied_company_ids = set(
        (
            await db.execute(
                select(Application.company_id).where(Application.user_id == user.id)
            )
        ).scalars().all()
    )
    contact_company_ids = set(
        (
            await db.execute(
                select(Contact.company_id).where(Contact.user_id == user.id, Contact.company_id.is_not(None))
            )
        ).scalars().all()
    )
    connected_ids = watch_ids | applied_company_ids | contact_company_ids

    stmt = select(Company)
    has_q = bool(q and q.strip())
    if has_q:
        stmt = stmt.where(Company.name.ilike(f"%{q.strip()}%"))
    if watchlisted_only:
        if not watch_ids:
            return []
        stmt = stmt.where(Company.id.in_(watch_ids))
    rows = (await db.execute(stmt.order_by(Company.name.asc()).limit(250))).scalars().all()

    matched_company_ids: set[UUID] = set()
    if relevant_only and not has_q and not watchlisted_only:
        from sqlalchemy.orm import selectinload
        prof = (await db.execute(select(CandidateProfile).where(CandidateProfile.user_id == user.id))).scalar_one_or_none()
        if prof and (prof.target_roles or prof.skills_json or prof.profile_embedding is not None):
            live_jobs = (
                await db.execute(
                    select(CanonicalJob)
                    .where(CanonicalJob.status == "live")
                    .options(selectinload(CanonicalJob.company))
                    .limit(400)
                )
            ).scalars().all()
            ps = extract_profile_skills(prof)
            prt = _role_tokens(prof)
            pb = detect_domain_bucket(getattr(prof, "domain", None), prof.target_roles, ps, prof.headline)
            for j in live_jobs:
                cm = compute_canonical_match(j, prof, company_name=j.company.name if j.company else "", pre_bucket=pb, pre_role_tokens=prt, pre_skills=ps)
                if cm.passes_best_match_gate:
                    matched_company_ids.add(j.company_id)

    result = []
    for c in rows:
        is_conn = c.id in connected_ids
        is_agency = is_staffing_agency(c.name)
        if relevant_only and not has_q and not watchlisted_only:
            if is_agency and not is_conn:
                continue
            if (connected_ids or matched_company_ids) and not (is_conn or c.id in matched_company_ids):
                continue
        item = _public_company_summary(c)
        item["watchlisted"] = c.id in watch_ids
        item["connected"] = is_conn
        item["matched_jobs"] = c.id in matched_company_ids
        result.append(item)
    result.sort(key=lambda x: (0 if x["watchlisted"] else (1 if x["connected"] else (2 if x["matched_jobs"] else 3)), x["name"].lower()))
    return result[:100]


@router.get("/companies/{company_id}")
async def get_company_dossier(
    company_id: UUID,
    user: User = Depends(require_candidate_or_admin),
    db: AsyncSession = Depends(get_db),
) -> dict:
    comp = await db.get(Company, company_id)
    if not comp:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Company not found")

    watchlisted = (
        await db.execute(
            select(CompanyWatchlist).where(
                CompanyWatchlist.user_id == user.id,
                CompanyWatchlist.company_id == comp.id,
            )
        )
    ).scalar_one_or_none() is not None

    from sqlalchemy.orm import selectinload
    jobs = (
        await db.execute(
            select(CanonicalJob)
            .where(CanonicalJob.company_id == comp.id, CanonicalJob.status == "live")
            .options(selectinload(CanonicalJob.company), selectinload(CanonicalJob.sources))
            .order_by(CanonicalJob.first_seen_at.desc())
            .limit(20)
        )
    ).scalars().all()

    contacts = (
        await db.execute(
            select(Contact).where(Contact.user_id == user.id, Contact.company_id == comp.id)
        )
    ).scalars().all()
    apps = (
        await db.execute(
            select(Application).where(
                Application.user_id == user.id, Application.company_id == comp.id
            )
        )
    ).scalars().all()

    summary = _public_company_summary(comp)
    summary["watchlisted"] = watchlisted
    return {
        "company": summary,
        "live_jobs": [serialize_job(j) for j in jobs],
        "contacts": [ContactOut.model_validate(c) for c in contacts],
        "application_count": len(apps),
    }


@router.post("/companies/{company_id}/watchlist")
async def toggle_watchlist(
    company_id: UUID,
    user: User = Depends(require_candidate_or_admin),
    db: AsyncSession = Depends(get_db),
) -> dict:
    comp = await db.get(Company, company_id)
    if not comp:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Company not found")
    existing = (
        await db.execute(
            select(CompanyWatchlist).where(
                CompanyWatchlist.user_id == user.id,
                CompanyWatchlist.company_id == company_id,
            )
        )
    ).scalar_one_or_none()
    if existing:
        await db.delete(existing)
        comp.watchlist_count = max(0, comp.watchlist_count - 1)
        watchlisted = False
    else:
        db.add(CompanyWatchlist(user_id=user.id, company_id=company_id))
        comp.watchlist_count += 1
        watchlisted = True
    await db.commit()
    return {"company_id": str(company_id), "watchlisted": watchlisted, "watchlist_count": comp.watchlist_count}


# Contacts
@router.get("/contacts", response_model=list[ContactOut])
async def list_contacts(
    company_id: UUID | None = None,
    user: User = Depends(require_candidate_or_admin),
    db: AsyncSession = Depends(get_db),
) -> list[ContactOut]:
    stmt = select(Contact).where(Contact.user_id == user.id)
    if company_id:
        stmt = stmt.where(Contact.company_id == company_id)
    rows = (await db.execute(stmt.order_by(Contact.created_at.desc()))).scalars().all()
    return [ContactOut.model_validate(r) for r in rows]


@router.post("/contacts", response_model=ContactOut, status_code=status.HTTP_201_CREATED)
async def create_contact(
    payload: ContactCreateRequest,
    user: User = Depends(require_candidate_or_admin),
    db: AsyncSession = Depends(get_db),
) -> ContactOut:
    c = Contact(user_id=user.id, **payload.model_dump())
    db.add(c)
    await db.commit()
    await db.refresh(c)
    return ContactOut.model_validate(c)


@router.patch("/contacts/{contact_id}", response_model=ContactOut)
async def update_contact(
    contact_id: UUID,
    payload: ContactUpdateRequest,
    user: User = Depends(require_candidate_or_admin),
    db: AsyncSession = Depends(get_db),
) -> ContactOut:
    c = (
        await db.execute(
            select(Contact).where(Contact.id == contact_id, Contact.user_id == user.id)
        )
    ).scalar_one_or_none()
    if not c:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Contact not found")
    for k, v in payload.model_dump(exclude_unset=True).items():
        setattr(c, k, v)
    await db.commit()
    await db.refresh(c)
    return ContactOut.model_validate(c)


@router.delete("/contacts/{contact_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_contact(
    contact_id: UUID,
    user: User = Depends(require_candidate_or_admin),
    db: AsyncSession = Depends(get_db),
) -> None:
    c = (
        await db.execute(
            select(Contact).where(Contact.id == contact_id, Contact.user_id == user.id)
        )
    ).scalar_one_or_none()
    if not c:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Contact not found")
    await db.delete(c)
    await db.commit()


# Interviews
@router.get("/interviews", response_model=list[InterviewOut])
async def list_interviews(
    application_id: UUID | None = None,
    user: User = Depends(require_candidate_or_admin),
    db: AsyncSession = Depends(get_db),
) -> list[InterviewOut]:
    stmt = select(Interview).where(Interview.user_id == user.id)
    if application_id:
        stmt = stmt.where(Interview.application_id == application_id)
    rows = (await db.execute(stmt.order_by(Interview.scheduled_at.asc()))).scalars().all()
    return [InterviewOut.model_validate(r) for r in rows]


@router.post("/interviews", response_model=InterviewOut, status_code=status.HTTP_201_CREATED)
async def create_interview(
    payload: InterviewCreateRequest,
    user: User = Depends(require_candidate_or_admin),
    db: AsyncSession = Depends(get_db),
) -> InterviewOut:
    app_rec = (
        await db.execute(
            select(Application).where(
                Application.id == payload.application_id, Application.user_id == user.id
            )
        )
    ).scalar_one_or_none()
    if not app_rec:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Application not found")
    iv = Interview(user_id=user.id, **payload.model_dump())
    db.add(iv)
    await db.commit()
    await db.refresh(iv)
    return InterviewOut.model_validate(iv)


@router.patch("/interviews/{interview_id}", response_model=InterviewOut)
async def update_interview(
    interview_id: UUID,
    payload: InterviewUpdateRequest,
    user: User = Depends(require_candidate_or_admin),
    db: AsyncSession = Depends(get_db),
) -> InterviewOut:
    iv = (
        await db.execute(
            select(Interview).where(Interview.id == interview_id, Interview.user_id == user.id)
        )
    ).scalar_one_or_none()
    if not iv:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Interview not found")
    for k, v in payload.model_dump(exclude_unset=True).items():
        setattr(iv, k, v)
    await db.commit()
    await db.refresh(iv)
    return InterviewOut.model_validate(iv)


@router.delete("/interviews/{interview_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_interview(
    interview_id: UUID,
    user: User = Depends(require_candidate_or_admin),
    db: AsyncSession = Depends(get_db),
) -> None:
    iv = (
        await db.execute(
            select(Interview).where(Interview.id == interview_id, Interview.user_id == user.id)
        )
    ).scalar_one_or_none()
    if not iv:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Interview not found")
    await db.delete(iv)
    await db.commit()


# Tasks
@router.get("/tasks", response_model=list[TaskOut])
async def list_tasks(
    pending_only: bool = False,
    user: User = Depends(require_candidate_or_admin),
    db: AsyncSession = Depends(get_db),
) -> list[TaskOut]:
    stmt = select(Task).where(Task.user_id == user.id)
    if pending_only:
        stmt = stmt.where(Task.completed_at.is_(None))
    rows = (await db.execute(stmt.order_by(Task.created_at.desc()))).scalars().all()
    return [TaskOut.model_validate(r) for r in rows]


@router.post("/tasks", response_model=TaskOut, status_code=status.HTTP_201_CREATED)
async def create_task(
    payload: TaskCreateRequest,
    user: User = Depends(require_candidate_or_admin),
    db: AsyncSession = Depends(get_db),
) -> TaskOut:
    t = Task(user_id=user.id, **payload.model_dump())
    db.add(t)
    await db.commit()
    await db.refresh(t)
    return TaskOut.model_validate(t)


@router.patch("/tasks/{task_id}", response_model=TaskOut)
async def update_task(
    task_id: UUID,
    payload: TaskUpdateRequest,
    user: User = Depends(require_candidate_or_admin),
    db: AsyncSession = Depends(get_db),
) -> TaskOut:
    t = (
        await db.execute(select(Task).where(Task.id == task_id, Task.user_id == user.id))
    ).scalar_one_or_none()
    if not t:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Task not found")
    if payload.title is not None:
        t.title = payload.title
    if payload.due_at is not None:
        t.due_at = payload.due_at
    if payload.priority is not None:
        t.priority = payload.priority
    if payload.completed is not None:
        t.completed_at = datetime.now(UTC) if payload.completed else None
    await db.commit()
    await db.refresh(t)
    return TaskOut.model_validate(t)


@router.delete("/tasks/{task_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_task(
    task_id: UUID,
    user: User = Depends(require_candidate_or_admin),
    db: AsyncSession = Depends(get_db),
) -> None:
    t = (
        await db.execute(select(Task).where(Task.id == task_id, Task.user_id == user.id))
    ).scalar_one_or_none()
    if not t:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Task not found")
    await db.delete(t)
    await db.commit()


# Notifications
@router.get("/notifications", response_model=list[NotificationOut])
async def list_notifications(
    unread_only: bool = False,
    limit: int = Query(default=30, ge=1, le=100),
    user: User = Depends(require_candidate_or_admin),
    db: AsyncSession = Depends(get_db),
) -> list[NotificationOut]:
    stmt = select(Notification).where(Notification.user_id == user.id)
    if unread_only:
        stmt = stmt.where(Notification.read_at.is_(None))
    rows = (
        await db.execute(stmt.order_by(Notification.created_at.desc()).limit(limit))
    ).scalars().all()
    return [NotificationOut.model_validate(r) for r in rows]


@router.post("/notifications/{notification_id}/read")
async def mark_notification_read(
    notification_id: UUID,
    user: User = Depends(require_candidate_or_admin),
    db: AsyncSession = Depends(get_db),
) -> dict:
    n = (
        await db.execute(
            select(Notification).where(
                Notification.id == notification_id, Notification.user_id == user.id
            )
        )
    ).scalar_one_or_none()
    if not n:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Notification not found")
    n.read_at = datetime.now(UTC)
    await db.commit()
    return {"status": "read"}
