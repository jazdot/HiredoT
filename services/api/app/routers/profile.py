"""MasterProfile JSON Builder and STAR Story Bank with provenance verification."""
from datetime import UTC, datetime
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.llm_router import generate_embedding
from app.ai.pipeline import _profile_to_text
from app.core.database import get_db
from app.core.security import require_scopes
from app.ingestion.ats_bridge_client import AtsBridgeClient
from app.models.auth import User
from app.models.profile import CandidateProfile, StarStory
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
    user: User = Depends(require_scopes("profile:read")),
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
    user: User = Depends(require_scopes("profile:write")),
    db: AsyncSession = Depends(get_db),
) -> ProfileOut:
    profile = (
        await db.execute(select(CandidateProfile).where(CandidateProfile.user_id == user.id))
    ).scalar_one_or_none()
    if not profile:
        profile = CandidateProfile(user_id=user.id)
        db.add(profile)

    for field_name, val in payload.model_dump(exclude_unset=True).items():
        setattr(profile, field_name, val)

    profile.profile_embedding = await generate_embedding(db, user.id, _profile_to_text(profile))
    await db.commit()
    await db.refresh(profile)
    return ProfileOut.model_validate(profile)


@router.get("/star-stories", response_model=list[StarStoryOut])
async def list_star_stories(
    user: User = Depends(require_scopes("profile:read")),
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
    user: User = Depends(require_scopes("profile:write")),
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
    user: User = Depends(require_scopes("profile:write")),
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
    user: User = Depends(require_scopes("profile:write")),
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
    user: User = Depends(require_scopes("profile:write")),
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
