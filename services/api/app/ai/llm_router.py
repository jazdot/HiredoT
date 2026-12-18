"""BYOK Multi-Provider LiteLLM Router with Fernet key decryption, embeddings, and cost logging."""
from dataclasses import dataclass
from datetime import UTC, datetime
from decimal import Decimal
import hashlib
import json
import math
import time
from typing import Any, TypeVar
from uuid import UUID

import litellm
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.crypto import decrypt_secret
from app.models.auth import UserAiConfig
from app.models.observability import AiUsageLog

T = TypeVar("T", bound=BaseModel)

# Fallback per-1k token pricing if litellm pricing map misses custom/local models
FALLBACK_COST_PER_1K = {
    "openai": (0.00015, 0.00060),
    "gemini": (0.00010, 0.00040),
    "anthropic": (0.00300, 0.01500),
    "ollama": (0.0, 0.0),
    "deterministic": (0.0, 0.0),
}


@dataclass
class ResolvedLlmConfig:
    provider: str
    model_fast: str
    model_deep: str
    embedding_model: str
    api_key: str | None
    base_url: str | None
    monthly_budget_usd: Decimal


def deterministic_embed_768(text: str) -> list[float]:
    """Zero-token deterministic 768-d normalized feature vector for offline/local triage."""
    vec = [0.0] * 768
    cleaned = (text or "").lower()
    tokens = [t for t in cleaned.replace("/", " ").replace("-", " ").split() if len(t) >= 2]
    if not tokens:
        return vec
    for tok in tokens:
        h = hashlib.blake2b(tok.encode("utf-8"), digest_size=8).digest()
        idx = int.from_bytes(h[:4], "big") % 768
        sign = 1.0 if (h[4] & 1) == 0 else -1.0
        vec[idx] += sign
    norm = math.sqrt(sum(v * v for v in vec)) or 1.0
    return [round(v / norm, 6) for v in vec]


def cosine_similarity(a: list[float] | None, b: list[float] | None) -> float:
    if not a or not b or len(a) != len(b):
        return 0.0
    dot = sum(x * y for x, y in zip(a, b))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(y * y for y in b))
    if na == 0.0 or nb == 0.0:
        return 0.0
    return max(0.0, min(1.0, dot / (na * nb)))


def _litellm_model_name(provider: str, model: str) -> str:
    if "/" in model:
        return model
    if provider == "gemini":
        return f"gemini/{model}"
    if provider == "anthropic":
        return f"anthropic/{model}"
    if provider == "ollama":
        return f"ollama/{model}"
    return model


def _estimate_cost(provider: str, model: str, prompt_tokens: int, completion_tokens: int) -> Decimal:
    if provider in ("ollama", "deterministic"):
        return Decimal("0.000000")
    try:
        cost = litellm.cost_per_token(
            model=_litellm_model_name(provider, model),
            prompt_tokens=prompt_tokens,
            completion_tokens=completion_tokens,
        )
        total = float(cost[0] + cost[1]) if isinstance(cost, tuple) else float(cost)
        return Decimal(f"{total:.6f}")
    except Exception:
        in_rate, out_rate = FALLBACK_COST_PER_1K.get(provider, (0.0005, 0.0015))
        total = (prompt_tokens / 1000.0) * in_rate + (completion_tokens / 1000.0) * out_rate
        return Decimal(f"{total:.6f}")


async def resolve_user_llm_config(db: AsyncSession, user_id: UUID) -> ResolvedLlmConfig:
    settings = get_settings()
    cfg = (
        await db.execute(
            select(UserAiConfig)
            .where(UserAiConfig.user_id == user_id, UserAiConfig.is_active.is_(True))
            .order_by(UserAiConfig.updated_at.desc())
        )
    ).scalars().first()
    if cfg:
        api_key = decrypt_secret(cfg.encrypted_api_key) if cfg.encrypted_api_key else None
        return ResolvedLlmConfig(
            provider=cfg.provider,
            model_fast=cfg.model_fast,
            model_deep=cfg.model_deep,
            embedding_model=cfg.embedding_model or settings.default_embedding_model,
            api_key=api_key,
            base_url=cfg.base_url,
            monthly_budget_usd=cfg.monthly_budget_usd,
        )

    provider = settings.default_llm_provider
    env_key = {
        "openai": settings.openai_api_key,
        "gemini": settings.gemini_api_key,
        "anthropic": settings.anthropic_api_key,
    }.get(provider, "")
    return ResolvedLlmConfig(
        provider=provider,
        model_fast=settings.default_model_fast,
        model_deep=settings.default_model_deep,
        embedding_model=settings.default_embedding_model,
        api_key=env_key or None,
        base_url=settings.ollama_base_url if provider == "ollama" else None,
        monthly_budget_usd=Decimal("25.00"),
    )


async def check_monthly_budget(db: AsyncSession, user_id: UUID, budget_usd: Decimal) -> None:
    month_start = datetime.now(UTC).replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    spent = (
        await db.execute(
            select(func.coalesce(func.sum(AiUsageLog.cost_usd), 0)).where(
                AiUsageLog.user_id == user_id,
                AiUsageLog.created_at >= month_start,
            )
        )
    ).scalar_one()
    if Decimal(str(spent)) >= budget_usd and budget_usd > Decimal("0"):
        raise RuntimeError(f"Monthly AI budget cap (${budget_usd}) reached")


async def log_ai_usage(
    db: AsyncSession,
    *,
    user_id: UUID,
    feature: str,
    provider: str,
    model: str,
    prompt_tokens: int,
    completion_tokens: int,
    latency_ms: int,
    status: str = "success",
    error_code: str | None = None,
) -> AiUsageLog:
    cost_usd = _estimate_cost(provider, model, prompt_tokens, completion_tokens)
    row = AiUsageLog(
        user_id=user_id,
        feature=feature,
        provider=provider,
        model=model,
        prompt_tokens=prompt_tokens,
        completion_tokens=completion_tokens,
        latency_ms=latency_ms,
        cost_usd=cost_usd,
        status=status,
        error_code=error_code,
    )
    db.add(row)
    await db.flush()
    return row


async def generate_embedding(
    db: AsyncSession, user_id: UUID, text: str
) -> list[float]:
    cfg = await resolve_user_llm_config(db, user_id)
    if not cfg.api_key and cfg.provider != "ollama":
        return deterministic_embed_768(text)

    start = time.perf_counter()
    try:
        kwargs: dict[str, Any] = {
            "model": _litellm_model_name(cfg.provider, cfg.embedding_model),
            "input": [text[:6000]],
        }
        if cfg.api_key:
            kwargs["api_key"] = cfg.api_key
        if cfg.base_url:
            kwargs["api_base"] = cfg.base_url
        resp = await litellm.aembedding(**kwargs)
        raw_vec = list(resp.data[0]["embedding"])
        if len(raw_vec) < 768:
            raw_vec = raw_vec + [0.0] * (768 - len(raw_vec))
        elif len(raw_vec) > 768:
            raw_vec = raw_vec[:768]
        usage = getattr(resp, "usage", None)
        pt = getattr(usage, "prompt_tokens", 0) or 0
        await log_ai_usage(
            db,
            user_id=user_id,
            feature="embedding",
            provider=cfg.provider,
            model=cfg.embedding_model,
            prompt_tokens=pt,
            completion_tokens=0,
            latency_ms=int((time.perf_counter() - start) * 1000),
        )
        return raw_vec
    except Exception:
        return deterministic_embed_768(text)


async def call_structured_llm(
    db: AsyncSession,
    *,
    user_id: UUID,
    feature: str,
    system_prompt: str,
    user_prompt: str,
    schema_cls: type[T],
    use_deep: bool = True,
    completion_fn: Any = None,
) -> tuple[T | None, str, dict]:
    """Invoke LiteLLM (or injected test completion_fn) with strict Pydantic validation & token logging."""
    cfg = await resolve_user_llm_config(db, user_id)
    await check_monthly_budget(db, user_id, cfg.monthly_budget_usd)
    model = cfg.model_deep if use_deep else cfg.model_fast

    if completion_fn is None and not cfg.api_key and cfg.provider not in ("ollama", "deterministic"):
        return None, "deterministic", {"fallback": "no_api_key"}

    start = time.perf_counter()
    try:
        caller = completion_fn or litellm.acompletion
        kwargs: dict[str, Any] = {
            "model": _litellm_model_name(cfg.provider, model),
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
            "temperature": 0.1,
            "response_format": {"type": "json_object"},
        }
        if cfg.api_key:
            kwargs["api_key"] = cfg.api_key
        if cfg.base_url:
            kwargs["api_base"] = cfg.base_url

        resp = await caller(**kwargs)
        latency_ms = int((time.perf_counter() - start) * 1000)
        raw_content = resp.choices[0].message.content
        usage = getattr(resp, "usage", None)
        pt = int(getattr(usage, "prompt_tokens", 0) or 0)
        ct = int(getattr(usage, "completion_tokens", 0) or 0)

        parsed_dict = json.loads(raw_content) if isinstance(raw_content, str) else raw_content
        validated = schema_cls.model_validate(parsed_dict)

        await log_ai_usage(
            db,
            user_id=user_id,
            feature=feature,
            provider=cfg.provider,
            model=model,
            prompt_tokens=pt,
            completion_tokens=ct,
            latency_ms=latency_ms,
            status="success",
        )
        return validated, f"{cfg.provider}/{model}", {"prompt_tokens": pt, "completion_tokens": ct}
    except Exception as exc:
        latency_ms = int((time.perf_counter() - start) * 1000)
        await log_ai_usage(
            db,
            user_id=user_id,
            feature=feature,
            provider=cfg.provider,
            model=model,
            prompt_tokens=0,
            completion_tokens=0,
            latency_ms=latency_ms,
            status="error",
            error_code=type(exc).__name__[:64],
        )
        if completion_fn is not None:
            # If test explicitly injected an LLM function that tried injection or failed validation, surface/fallback cleanly
            return None, "deterministic", {"error": str(exc)}
        return None, "deterministic", {"fallback": str(exc)}
