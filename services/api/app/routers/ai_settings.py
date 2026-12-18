"""BYOK LLM Provider Configurations and AI Cost/Token Usage Ledger endpoints."""
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.crypto import encrypt_secret
from app.core.database import get_db
from app.core.security import get_current_user
from app.models.auth import User, UserAiConfig
from app.models.observability import AiUsageLog
from app.schemas.ai import AiConfigOut, AiConfigUpsertRequest, AiUsageLogOut

router = APIRouter(prefix="/api/v1/ai-settings", tags=["ai-settings"])


def _serialize_cfg(cfg: UserAiConfig) -> AiConfigOut:
    return AiConfigOut(
        id=cfg.id,
        provider=cfg.provider,
        model_fast=cfg.model_fast,
        model_deep=cfg.model_deep,
        embedding_model=cfg.embedding_model,
        base_url=cfg.base_url,
        has_api_key=bool(cfg.encrypted_api_key),
        monthly_budget_usd=cfg.monthly_budget_usd,
        is_active=cfg.is_active,
        updated_at=cfg.updated_at,
    )


@router.get("/configs", response_model=list[AiConfigOut])
async def list_ai_configs(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[AiConfigOut]:
    rows = (
        await db.execute(
            select(UserAiConfig)
            .where(UserAiConfig.user_id == user.id)
            .order_by(UserAiConfig.updated_at.desc())
        )
    ).scalars().all()
    return [_serialize_cfg(r) for r in rows]


@router.put("/configs", response_model=AiConfigOut)
async def upsert_ai_config(
    payload: AiConfigUpsertRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> AiConfigOut:
    existing = (
        await db.execute(
            select(UserAiConfig).where(
                UserAiConfig.user_id == user.id,
                UserAiConfig.provider == payload.provider,
            )
        )
    ).scalar_one_or_none()

    if payload.is_active:
        # Deactivate other provider configs for clean primary routing
        others = (
            await db.execute(select(UserAiConfig).where(UserAiConfig.user_id == user.id))
        ).scalars().all()
        for o in others:
            o.is_active = False

    if existing:
        existing.model_fast = payload.model_fast
        existing.model_deep = payload.model_deep
        existing.embedding_model = payload.embedding_model
        existing.base_url = payload.base_url
        if payload.api_key:
            existing.encrypted_api_key = encrypt_secret(payload.api_key.strip())
        existing.monthly_budget_usd = payload.monthly_budget_usd
        existing.is_active = payload.is_active
        cfg = existing
    else:
        cfg = UserAiConfig(
            user_id=user.id,
            provider=payload.provider,
            model_fast=payload.model_fast,
            model_deep=payload.model_deep,
            embedding_model=payload.embedding_model,
            base_url=payload.base_url,
            encrypted_api_key=encrypt_secret(payload.api_key.strip()) if payload.api_key else None,
            monthly_budget_usd=payload.monthly_budget_usd,
            is_active=payload.is_active,
        )
        db.add(cfg)

    await db.commit()
    await db.refresh(cfg)
    return _serialize_cfg(cfg)


@router.delete("/configs/{config_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_ai_config(
    config_id: UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> None:
    row = (
        await db.execute(
            select(UserAiConfig).where(
                UserAiConfig.id == config_id, UserAiConfig.user_id == user.id
            )
        )
    ).scalar_one_or_none()
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="AI config not found")
    await db.delete(row)
    await db.commit()


@router.get("/usage")
async def get_ai_usage_ledger(
    limit: int = Query(default=50, ge=1, le=200),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    logs = (
        await db.execute(
            select(AiUsageLog)
            .where(AiUsageLog.user_id == user.id)
            .order_by(AiUsageLog.created_at.desc())
            .limit(limit)
        )
    ).scalars().all()

    agg = (
        await db.execute(
            select(
                func.count(AiUsageLog.id),
                func.coalesce(func.sum(AiUsageLog.prompt_tokens), 0),
                func.coalesce(func.sum(AiUsageLog.completion_tokens), 0),
                func.coalesce(func.sum(AiUsageLog.cost_usd), 0),
            ).where(AiUsageLog.user_id == user.id)
        )
    ).one()

    by_feature_rows = (
        await db.execute(
            select(
                AiUsageLog.feature,
                func.count(AiUsageLog.id),
                func.coalesce(func.sum(AiUsageLog.cost_usd), 0),
            )
            .where(AiUsageLog.user_id == user.id)
            .group_by(AiUsageLog.feature)
        )
    ).all()

    return {
        "summary": {
            "total_calls": int(agg[0]),
            "total_prompt_tokens": int(agg[1]),
            "total_completion_tokens": int(agg[2]),
            "total_cost_usd": float(agg[3]),
        },
        "by_feature": [
            {"feature": f, "calls": int(c), "cost_usd": float(cost)}
            for f, c, cost in by_feature_rows
        ],
        "logs": [AiUsageLogOut.model_validate(l) for l in logs],
    }
