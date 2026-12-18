"""MasterProfile JSON Builder and STAR Story Bank with provenance verification."""
from datetime import UTC, datetime
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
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
