"""MasterProfile JSON Builder and STAR Story Bank with provenance verification."""
from datetime import UTC, datetime
from uuid import UUID

from pathlib import Path
import time
from uuid import uuid4
from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile, status
from fastapi.responses import FileResponse, JSONResponse
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.llm_router import generate_embedding
from app.ai.pipeline import _profile_to_text
from app.core.database import get_db
from app.core.security import require_scopes, require_candidate_scopes
from app.ingestion.ats_bridge_client import AtsBridgeClient
from app.models.auth import User
from app.models.profile import CandidateProfile, StarStory
from sqlalchemy.orm.attributes import flag_modified
from app.pdf.typst_compiler import profile_to_master_dict
from app.schemas.ai import (
    ProfileOut,
    ProfileUpdateRequest,
    StarStoryCreate,
    StarStoryOut,
    StarStoryUpdate,
)

router = APIRouter(prefix="/api/v1/profile", tags=["profile"])


@router.get("", response_model=ProfileOut)
async def get_profile(
    user: User = Depends(require_candidate_scopes("profile:read")),
    db: AsyncSession = Depends(get_db),
) -> ProfileOut:
    profile = (
        await db.execute(select(CandidateProfile).where(CandidateProfile.user_id == user.id))
    ).scalar_one_or_none()
    if not profile:
        profile = CandidateProfile(
            user_id=user.id,
            contact_json={"full_name": user.full_name, "email": user.email},
        )
        db.add(profile)
        await db.commit()
        await db.refresh(profile)
    return ProfileOut.model_validate(profile)


@router.put("", response_model=ProfileOut)
async def update_profile(
    payload: ProfileUpdateRequest,
    user: User = Depends(require_candidate_scopes("profile:write")),
    db: AsyncSession = Depends(get_db),
) -> ProfileOut:
    profile = (
        await db.execute(select(CandidateProfile).where(CandidateProfile.user_id == user.id))
    ).scalar_one_or_none()
    if not profile:
        profile = CandidateProfile(user_id=user.id)
        db.add(profile)

    updates = payload.model_dump(exclude_unset=True)
    for field_name, val in updates.items():
        setattr(profile, field_name, val)

    if "contact_links_json" in updates and payload.contact_links_json is not None:
        cjson = dict(profile.contact_json or {"full_name": user.full_name, "email": user.email})
        links = [str(payload.contact_links_json.get(k) or "").strip() for k in ("linkedin_url", "github_url", "portfolio_url")]
        links = [ln for ln in links if ln]
        cjson["phone"] = payload.contact_links_json.get("phone") or cjson.get("phone", "")
        cjson["location"] = payload.contact_links_json.get("city") or cjson.get("location", "")
        if links:
            cjson["links"] = links
        profile.contact_json = cjson
        flag_modified(profile, "contact_json")
    if "deal_breakers_json" in updates and payload.deal_breakers_json is not None and "exclude_keywords" in payload.deal_breakers_json:
        profile.exclude_keywords = [
            str(k).strip() for k in (payload.deal_breakers_json.get("exclude_keywords") or []) if str(k).strip()
        ]

    profile.profile_embedding = await generate_embedding(db, user.id, _profile_to_text(profile))
    await db.commit()
    await db.refresh(profile)
    return ProfileOut.model_validate(profile)


@router.get("/star-stories", response_model=list[StarStoryOut])
async def list_star_stories(
    user: User = Depends(require_candidate_scopes("profile:read")),
    db: AsyncSession = Depends(get_db),
) -> list[StarStoryOut]:
    rows = (
        await db.execute(
            select(StarStory)
            .where(StarStory.user_id == user.id)
            .order_by(StarStory.created_at.desc())
        )
    ).scalars().all()
    return [StarStoryOut.model_validate(r) for r in rows]


@router.post("/star-stories", response_model=StarStoryOut, status_code=status.HTTP_201_CREATED)
async def create_star_story(
    payload: StarStoryCreate,
    user: User = Depends(require_candidate_scopes("profile:write")),
    db: AsyncSession = Depends(get_db),
) -> StarStoryOut:
    profile = (
        await db.execute(select(CandidateProfile).where(CandidateProfile.user_id == user.id))
    ).scalar_one_or_none()

    provenance = payload.provenance
    verified_at = datetime.now(UTC) if provenance in ("profile_verified", "user_stated") else None

    if profile and provenance == "derived_unverified":
        try:
            ver = await AtsBridgeClient().verify_story(
                payload.model_dump(), profile_to_master_dict(profile)
            )
            provenance = ver.get("provenance", provenance)
            if provenance == "profile_verified":
                verified_at = datetime.now(UTC)
        except Exception:
            pass

    story = StarStory(
        user_id=user.id,
        title=payload.title,
        competency_tags=payload.competency_tags,
        situation=payload.situation,
        task=payload.task,
        action=payload.action,
        result=payload.result,
        quantified_metrics_json=payload.quantified_metrics_json,
        provenance=provenance,
        verified_at=verified_at,
    )
    db.add(story)
    await db.commit()
    await db.refresh(story)
    return StarStoryOut.model_validate(story)


@router.patch("/star-stories/{story_id}", response_model=StarStoryOut)
async def update_star_story(
    story_id: UUID,
    payload: StarStoryUpdate,
    user: User = Depends(require_candidate_scopes("profile:write")),
    db: AsyncSession = Depends(get_db),
) -> StarStoryOut:
    story = (
        await db.execute(
            select(StarStory).where(StarStory.id == story_id, StarStory.user_id == user.id)
        )
    ).scalar_one_or_none()
    if not story:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="STAR story not found")
    for k, v in payload.model_dump(exclude_unset=True).items():
        setattr(story, k, v)
    if payload.provenance in ("profile_verified", "user_stated"):
        story.verified_at = datetime.now(UTC)
    await db.commit()
    await db.refresh(story)
    return StarStoryOut.model_validate(story)


@router.post("/star-stories/{story_id}/verify")
async def verify_star_story(
    story_id: UUID,
    user: User = Depends(require_candidate_scopes("profile:write")),
    db: AsyncSession = Depends(get_db),
) -> dict:
    story = (
        await db.execute(
            select(StarStory).where(StarStory.id == story_id, StarStory.user_id == user.id)
        )
    ).scalar_one_or_none()
    if not story:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="STAR story not found")
    profile = (
        await db.execute(select(CandidateProfile).where(CandidateProfile.user_id == user.id))
    ).scalar_one_or_none()
    if not profile:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="MasterProfile required")

    res = await AtsBridgeClient().verify_story(
        {
            "title": story.title,
            "competency_tags": story.competency_tags,
            "situation": story.situation,
            "task": story.task,
            "action": story.action,
            "result": story.result,
            "provenance": story.provenance,
        },
        profile_to_master_dict(profile),
    )
    story.provenance = res.get("provenance", story.provenance)
    if story.provenance in ("profile_verified", "user_stated"):
        story.verified_at = datetime.now(UTC)
    await db.commit()
    return {"story_id": str(story.id), "provenance": story.provenance, "report": res.get("report")}


@router.delete("/star-stories/{story_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_star_story(
    story_id: UUID,
    user: User = Depends(require_candidate_scopes("profile:write")),
    db: AsyncSession = Depends(get_db),
) -> None:
    story = (
        await db.execute(
            select(StarStory).where(StarStory.id == story_id, StarStory.user_id == user.id)
        )
    ).scalar_one_or_none()
    if not story:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="STAR story not found")
    await db.delete(story)
    await db.commit()


@router.get("/autofill-bundle")
async def get_autofill_bundle(
    user: User = Depends(require_candidate_scopes("profile:read")),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Return unified autofill bundle combining MasterProfile, contact links, notice period & STAR proofs."""
    profile = (await db.execute(select(CandidateProfile).where(CandidateProfile.user_id == user.id))).scalar_one_or_none()
    if not profile:
        return {
            "full_name": user.full_name,
            "email": user.email,
            "phone": "",
            "location": "",
            "linkedin_url": "",
            "github_url": "",
            "portfolio_url": "",
            "notice_period_days": None,
            "visa_status": None,
            "min_salary": None,
            "salary_currency": "USD",
            "skills": [],
            "verified_stories_count": 0,
        }
    cjson = profile.contact_json or {}
    links_obj = profile.contact_links_json or {}
    raw_links = cjson.get("links") or []
    li = links_obj.get("linkedin_url") or next((l for l in raw_links if "linkedin" in str(l).lower()), "")
    gh = links_obj.get("github_url") or next((l for l in raw_links if "github" in str(l).lower()), "")
    pf = links_obj.get("portfolio_url") or ""
    stories_cnt = len(
        (await db.execute(select(StarStory.id).where(StarStory.user_id == user.id))).scalars().all()
    )
    return {
        "full_name": cjson.get("full_name") or user.full_name,
        "email": cjson.get("email") or user.email,
        "phone": links_obj.get("phone") or cjson.get("phone") or "",
        "location": links_obj.get("city") or cjson.get("location") or "",
        "linkedin_url": li,
        "github_url": gh,
        "portfolio_url": pf,
        "domain": profile.domain,
        "seniority_band": profile.seniority_band,
        "notice_period_days": profile.notice_period_days,
        "visa_status": profile.visa_status,
        "min_salary": profile.min_salary,
        "salary_currency": profile.salary_currency,
        "headline": profile.headline,
        "summary": profile.summary,
        "skills": [s if isinstance(s, str) else s.get("name", "") for s in (profile.skills_json or [])],
        "deal_breakers": profile.deal_breakers_json or {},
        "verified_stories_count": stories_cnt,
    }


MAX_RESUME_UPLOAD_BYTES = 5 * 1024 * 1024


@router.post("/resume-file")
async def upload_profile_resume_file(
    file: UploadFile = File(...),
    async_mode: bool = Query(default=False),
    auto_apply: bool = Query(default=True),
    replace_profile: bool = Query(default=True),
    sync_location: bool = Query(default=True),
    user: User = Depends(require_candidate_scopes("profile:write")),
    db: AsyncSession = Depends(get_db),
):
    from app.ai.llm_router import generate_embeddings_batch
    from app.ingestion.discovery import set_user_discovery_status
    from app.ingestion.resume_parser import extract_pdf_links, extract_resume_deterministic, extract_text_layout_aware, parse_resume_with_llm
    from app.ingestion.resume_vault import apply_parsed_resume_to_profile, save_uploaded_resume_file

    raw = await file.read(MAX_RESUME_UPLOAD_BYTES + 1)
    if len(raw) > MAX_RESUME_UPLOAD_BYTES:
        raise HTTPException(status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, detail="Resume exceeds 5 MB limit")
    if not raw:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Empty file uploaded")

    try:
        extracted_text = extract_text_layout_aware(raw, (file.filename or "resume.pdf").lower())
    except Exception as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Could not read document: {exc}") from exc
    if not extracted_text.strip():
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No selectable text found in uploaded document")

    profile = (await db.execute(select(CandidateProfile).where(CandidateProfile.user_id == user.id))).scalar_one_or_none()
    if not profile:
        profile = CandidateProfile(user_id=user.id, contact_json={"full_name": user.full_name, "email": user.email})
        db.add(profile)
        await db.flush()

    uploaded_meta = save_uploaded_resume_file(
        profile,
        raw_bytes=raw,
        original_filename=file.filename or "resume.pdf",
        content_type=file.content_type,
        extracted_text=extracted_text,
    )
    pdf_links = extract_pdf_links(raw, file.filename or "resume.pdf")
    preview = extract_resume_deterministic(extracted_text, user.full_name, user.email, pdf_links=pdf_links)
    counts = (
        apply_parsed_resume_to_profile(
            profile,
            preview,
            user,
            replace_profile=replace_profile,
            sync_location=sync_location,
        )
        if auto_apply
        else {}
    )
    vecs, _ = await generate_embeddings_batch(db, user.id, [_profile_to_text(profile)], allow_system_embed=True)
    if vecs:
        profile.profile_embedding = vecs[0]
    await db.commit()
    await db.refresh(profile)

    discovery_task_id: str | None = None
    if auto_apply:
        try:
            from app.workers.tasks import enqueue_ai_task, set_ai_task_state

            discovery_task_id = str(uuid4())
            await set_ai_task_state(
                discovery_task_id,
                {"task_id": discovery_task_id, "user_id": str(user.id), "status": "queued", "stage": "Refreshing matches for your new resume…", "started_at": time.time()},
            )
            await set_user_discovery_status(
                user.id,
                {"task_id": discovery_task_id, "status": "queued", "stage": "Refreshing matches for your new resume…"},
            )
            await enqueue_ai_task("task_discover_for_user", discovery_task_id, str(user.id), True)
        except Exception:
            discovery_task_id = None

    if not async_mode:
        return {
            "status": "completed",
            "uploaded_resume": uploaded_meta,
            "result": preview,
            "merged_counts": counts,
            "discovery_task_id": discovery_task_id,
            "profile": ProfileOut.model_validate(profile).model_dump(mode="json"),
        }

    from app.workers.tasks import enqueue_ai_task, set_ai_task_state
    task_id = str(uuid4())
    await set_ai_task_state(
        task_id,
        {
            "task_id": task_id,
            "user_id": str(user.id),
            "status": "queued",
            "stage": "AI extracting experience & skills…",
            "started_at": time.time(),
            "result": preview,
            "uploaded_resume": uploaded_meta,
        },
    )
    await enqueue_ai_task("task_parse_resume_llm", task_id, str(user.id), extracted_text[:8000], auto_apply, pdf_links)
    return JSONResponse(
        status_code=status.HTTP_202_ACCEPTED,
        content={
            "task_id": task_id,
            "status": "queued",
            "stage": "AI extracting experience & skills…",
            "poll_url": f"/api/v1/onboarding/parse-resume/tasks/{task_id}",
            "uploaded_resume": uploaded_meta,
            "preview": preview,
        },
    )


@router.get("/resume-file")
async def get_profile_resume_file(
    download: bool = Query(default=False),
    user: User = Depends(require_candidate_scopes("profile:read")),
    db: AsyncSession = Depends(get_db),
) -> FileResponse:
    profile = (await db.execute(select(CandidateProfile).where(CandidateProfile.user_id == user.id))).scalar_one_or_none()
    if not profile or not profile.uploaded_resume_path:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No uploaded resume found")
    fp = Path(profile.uploaded_resume_path)
    if not fp.exists():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Stored resume file missing")
    headers = {}
    fname = profile.uploaded_resume_filename or fp.name
    if download:
        headers["Content-Disposition"] = f'attachment; filename="{fname}"'
    else:
        headers["Content-Disposition"] = f'inline; filename="{fname}"'
    return FileResponse(
        path=str(fp),
        media_type=profile.uploaded_resume_mime or "application/pdf",
        headers=headers,
    )


@router.delete("/resume-file", status_code=status.HTTP_204_NO_CONTENT)
async def remove_profile_resume_file(
    user: User = Depends(require_candidate_scopes("profile:write")),
    db: AsyncSession = Depends(get_db),
) -> None:
    from app.ingestion.resume_vault import delete_uploaded_resume_file
    profile = (await db.execute(select(CandidateProfile).where(CandidateProfile.user_id == user.id))).scalar_one_or_none()
    if not profile:
        return None
    delete_uploaded_resume_file(profile)
    await db.commit()
    return None
