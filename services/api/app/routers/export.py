"""Full User Data ZIP Export & Import Roundtrip."""
from datetime import UTC, datetime
import io
import json
from uuid import UUID
import zipfile

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, status
from fastapi.responses import StreamingResponse
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.security import get_current_user
from app.ingestion.deduplicator import IncomingJobPayload, upsert_canonical_job
from app.models.auth import User
from app.models.jobs import CanonicalJob, Company
from app.models.pipeline import (
    Application,
    Contact,
    Interview,
    JobEvaluation,
    SavedSearch,
    TailoredResume,
    Task,
)
from app.models.profile import CandidateProfile, StarStory

router = APIRouter(prefix="/api/v1/export", tags=["export"])


def _json_dumps(data) -> str:
    return json.dumps(data, indent=2, default=str)


@router.get("/zip")
async def export_user_zip(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> StreamingResponse:
    profile = (
        await db.execute(select(CandidateProfile).where(CandidateProfile.user_id == user.id))
    ).scalar_one_or_none()
    stories = (
        await db.execute(select(StarStory).where(StarStory.user_id == user.id))
    ).scalars().all()
    apps = (
        await db.execute(select(Application).where(Application.user_id == user.id))
    ).scalars().all()
    contacts = (
        await db.execute(select(Contact).where(Contact.user_id == user.id))
    ).scalars().all()
    interviews = (
        await db.execute(select(Interview).where(Interview.user_id == user.id))
    ).scalars().all()
    tasks = (
        await db.execute(select(Task).where(Task.user_id == user.id))
    ).scalars().all()
    searches = (
        await db.execute(select(SavedSearch).where(SavedSearch.user_id == user.id))
    ).scalars().all()
    resumes = (
        await db.execute(select(TailoredResume).where(TailoredResume.user_id == user.id))
    ).scalars().all()

    job_ids = list({a.canonical_job_id for a in apps})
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
    comp_ids = list({a.company_id for a in apps})
    comps = (
        {
            c.id: c
            for c in (
                await db.execute(select(Company).where(Company.id.in_(comp_ids)))
            ).scalars().all()
        }
        if comp_ids
        else {}
    )

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr(
            "manifest.json",
            _json_dumps(
                {
                    "format": "hiredot-export-v1",
                    "exported_at": datetime.now(UTC).isoformat(),
                    "user_email": user.email,
                }
            ),
        )
        zf.writestr(
            "profile.json",
            _json_dumps(
                {
                    "headline": profile.headline,
                    "summary": profile.summary,
                    "target_roles": profile.target_roles,
                    "target_locations": profile.target_locations,
                    "work_modes": profile.work_modes,
                    "exclude_keywords": profile.exclude_keywords,
                    "min_salary": profile.min_salary,
                    "salary_currency": profile.salary_currency,
                    "years_experience": profile.years_experience,
                    "visa_status": profile.visa_status,
                    "contact_json": profile.contact_json,
                    "skills_json": profile.skills_json,
                    "experiences_json": profile.experiences_json,
                    "education_json": profile.education_json,
                    "projects_json": profile.projects_json,
                    "certifications_json": profile.certifications_json,
                    "proof_points_json": profile.proof_points_json,
                }
                if profile
                else {}
            ),
        )
        zf.writestr(
            "star_stories.json",
            _json_dumps(
                [
                    {
                        "title": s.title,
                        "competency_tags": s.competency_tags,
                        "situation": s.situation,
                        "task": s.task,
                        "action": s.action,
                        "result": s.result,
                        "quantified_metrics_json": s.quantified_metrics_json,
                        "provenance": s.provenance,
                    }
                    for s in stories
                ]
            ),
        )
        zf.writestr(
            "applications.json",
            _json_dumps(
                [
                    {
                        "stage": a.stage,
                        "applied_at": a.applied_at,
                        "first_response_at": a.first_response_at,
                        "source_channel": a.source_channel,
                        "notes_md": a.notes_md,
                        "job_title": jobs[a.canonical_job_id].title if a.canonical_job_id in jobs else "Role",
                        "job_url": jobs[a.canonical_job_id].direct_apply_url if a.canonical_job_id in jobs else "",
                        "job_description": jobs[a.canonical_job_id].description_raw if a.canonical_job_id in jobs else "",
                        "company_name": comps[a.company_id].name if a.company_id in comps else "Company",
                    }
                    for a in apps
                ]
            ),
        )
        zf.writestr(
            "contacts.json",
            _json_dumps(
                [
                    {
                        "name": c.name,
                        "role_title": c.role_title,
                        "email": c.email,
                        "linkedin_url": c.linkedin_url,
                        "relationship": c.relationship,
                        "notes": c.notes,
                    }
                    for c in contacts
                ]
            ),
        )
        zf.writestr(
            "tasks.json",
            _json_dumps(
                [
                    {
                        "title": t.title,
                        "priority": t.priority,
                        "due_at": t.due_at,
                        "completed_at": t.completed_at,
                    }
                    for t in tasks
                ]
            ),
        )
        zf.writestr(
            "saved_searches.json",
            _json_dumps(
                [
                    {
                        "name": s.name,
                        "filters_json": s.filters_json,
                        "alert_enabled": s.alert_enabled,
                        "alert_channels": s.alert_channels,
                    }
                    for s in searches
                ]
            ),
        )
        zf.writestr(
            "interviews_count.json",
            _json_dumps({"count": len(interviews), "resumes_count": len(resumes)}),
        )

    buf.seek(0)
    return StreamingResponse(
        buf,
        media_type="application/zip",
        headers={"Content-Disposition": "attachment; filename=hiredot-backup.zip"},
    )


@router.post("/import")
async def import_user_zip(
    file: UploadFile = File(...),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    raw = await file.read()
    try:
        zf = zipfile.ZipFile(io.BytesIO(raw))
    except zipfile.BadZipFile as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid ZIP archive") from exc

    if "manifest.json" not in zf.namelist():
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Missing manifest.json")

    counts = {"stories": 0, "applications": 0, "contacts": 0, "tasks": 0, "saved_searches": 0}

    if "profile.json" in zf.namelist():
        pdata = json.loads(zf.read("profile.json"))
        if pdata:
            profile = (
                await db.execute(select(CandidateProfile).where(CandidateProfile.user_id == user.id))
            ).scalar_one_or_none()
            if not profile:
                profile = CandidateProfile(user_id=user.id)
                db.add(profile)
            for k in (
                "headline", "summary", "target_roles", "target_locations", "work_modes",
                "exclude_keywords", "min_salary", "salary_currency", "years_experience",
                "visa_status", "contact_json", "skills_json", "experiences_json",
                "education_json", "projects_json", "certifications_json", "proof_points_json",
            ):
                if k in pdata:
                    setattr(profile, k, pdata[k])

    if "star_stories.json" in zf.namelist():
        for s in json.loads(zf.read("star_stories.json")):
            db.add(StarStory(user_id=user.id, **s))
            counts["stories"] += 1

    if "contacts.json" in zf.namelist():
        for c in json.loads(zf.read("contacts.json")):
            db.add(Contact(user_id=user.id, **c))
            counts["contacts"] += 1

    if "tasks.json" in zf.namelist():
        for t in json.loads(zf.read("tasks.json")):
            db.add(
                Task(
                    user_id=user.id,
                    title=t["title"],
                    priority=t.get("priority", "medium"),
                )
            )
            counts["tasks"] += 1

    if "saved_searches.json" in zf.namelist():
        for ss in json.loads(zf.read("saved_searches.json")):
            db.add(SavedSearch(user_id=user.id, **ss))
            counts["saved_searches"] += 1

    if "applications.json" in zf.namelist():
        for a in json.loads(zf.read("applications.json")):
            if not a.get("job_url"):
                continue
            res = await upsert_canonical_job(
                db,
                IncomingJobPayload(
                    title=a.get("job_title") or "Role",
                    company_name=a.get("company_name") or "Company",
                    source_url=a["job_url"],
                    source_type=a.get("source_channel") or "extension",
                    description_raw=a.get("job_description") or a.get("job_title") or "",
                ),
            )
            existing_app = (
                await db.execute(
                    select(Application).where(
                        Application.user_id == user.id,
                        Application.canonical_job_id == res.canonical_job.id,
                    )
                )
            ).scalar_one_or_none()
            if not existing_app:
                db.add(
                    Application(
                        user_id=user.id,
                        canonical_job_id=res.canonical_job.id,
                        company_id=res.canonical_job.company_id,
                        stage=a.get("stage", "saved"),
                        source_channel=a.get("source_channel", "import"),
                        notes_md=a.get("notes_md", ""),
                    )
                )
                counts["applications"] += 1

    await db.commit()
    return {"status": "imported", "counts": counts}
