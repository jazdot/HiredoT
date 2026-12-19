"""BYOK Multi-Provider LiteLLM Router with Redis slot semaphore, GBNF json_schema enforcement, and cost logging."""
import asyncio
from contextlib import asynccontextmanager
from dataclasses import dataclass
from datetime import UTC, datetime
from decimal import Decimal
import hashlib
import json
import math
import re
import time
from typing import Any, AsyncIterator, TypeVar
from uuid import UUID, uuid4

import httpx
import litellm
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.crypto import decrypt_secret
from app.core.rate_limit import get_redis
from app.models.auth import User, UserAiConfig
from app.models.observability import AiUsageLog

T = TypeVar("T", bound=BaseModel)

FALLBACK_COST_PER_1K = {
    "openai": (0.00015, 0.00060),
    "gemini": (0.00010, 0.00040),
    "anthropic": (0.00300, 0.01500),
    "ollama": (0.0, 0.0),
    "openai_compatible": (0.0, 0.0),
    "deterministic": (0.0, 0.0),
}

FEATURE_GENERATION_DEFAULTS: dict[str, tuple[float, int]] = {
    "email_parse": (0.0, 200),
    "eval_8block": (0.1, 480),
    "draft_answers": (0.2, 420),
    "cv_tailor": (0.1, 750),
    "gambit_pitch": (0.1, 450),
    "resume_parse": (0.0, 750),
}

_SLOT_LOCK_KEY = "hiredot:llm:slot_lock"
_SLOT_LOCK_TTL_SECONDS = 450
_SLOT_RELEASE_LUA = """
if redis.call("get", KEYS[1]) == ARGV[1] then
    return redis.call("del", KEYS[1])
else
    return 0
end
"""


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
    """Zero-token deterministic 768-d normalized feature vector for offline fallback."""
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
    if provider in ("openai_compatible", "openrouter"):
        return f"openai/{model}"
    return model


def _estimate_cost(provider: str, model: str, prompt_tokens: int, completion_tokens: int) -> Decimal:
    if provider in ("ollama", "deterministic", "openai_compatible"):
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


def _extract_json_str(raw: str) -> str:
    text = (raw or "").strip()
    fence = re.match(r"^```(?:json)?\s*(.*?)\s*```$", text, re.S | re.I)
    if fence:
        text = fence.group(1).strip()
    start = text.find("{")
    end = text.rfind("}")
    if start != -1 and end > start:
        return text[start : end + 1]
    return text


def _inline_json_schema(schema_cls: type[BaseModel]) -> dict[str, Any]:
    """Expand Pydantic JSON Schema removing $defs/$ref so llama.cpp GBNF compiles reliably."""
    raw = schema_cls.model_json_schema()
    defs = raw.pop("$defs", {})

    def resolve(node: Any) -> Any:
        if isinstance(node, dict):
            if "$ref" in node:
                ref_name = node["$ref"].split("/")[-1]
                return resolve(dict(defs.get(ref_name, {})))
            out: dict[str, Any] = {}
            for k, v in node.items():
                if k in ("title", "default"):
                    continue
                out[k] = resolve(v)
            if out.get("type") == "object" and "additionalProperties" not in out and "properties" in out:
                out["additionalProperties"] = False
            return out
        if isinstance(node, list):
            return [resolve(x) for x in node]
        return node

    return resolve(raw)


@asynccontextmanager
async def acquire_llm_slot(*, enabled: bool = True, wait_timeout: float = 420.0, ttl_seconds: int | None = None) -> AsyncIterator[None]:
    """Distributed Redis concurrency=1 mutex protecting shared 3GPP/DoTrade slots on llm-server."""
    if not enabled:
        yield
        return

    token = str(uuid4())
    acquired = False
    redis = None
    try:
        redis = get_redis()
        deadline = time.monotonic() + wait_timeout
        while time.monotonic() < deadline:
            if await redis.set(_SLOT_LOCK_KEY, token, nx=True, ex=(ttl_seconds or _SLOT_LOCK_TTL_SECONDS)):
                acquired = True
                break
            await asyncio.sleep(0.5)
    except Exception:
        yield
        return

    if not acquired:
        raise TimeoutError("Timed out waiting for HiredoT LLM slot semaphore")

    try:
        yield
    finally:
        if redis is not None:
            try:
                await asyncio.shield(redis.eval(_SLOT_RELEASE_LUA, 1, _SLOT_LOCK_KEY, token))
            except asyncio.CancelledError:
                try:
                    asyncio.get_running_loop().create_task(
                        redis.eval(_SLOT_RELEASE_LUA, 1, _SLOT_LOCK_KEY, token)
                    )
                except Exception:
                    pass
            except Exception:
                pass


def is_email_allowed_for_lab_llm(
    email: str | None,
    *,
    allow_lab_llm: bool | None = None,
    role: str | None = None,
    preferences_json: dict | None = None,
) -> bool:
    if role == "guest":
        return bool(allow_lab_llm)
    if allow_lab_llm is True:
        return True
    if (preferences_json or {}).get("llm_policy") == "byok_only":
        return False
    allowlist = get_settings().parsed_lab_llm_emails()
    if not allowlist:
        return True
    return (email or "").strip().lower() in allowlist


async def resolve_user_llm_config(db: AsyncSession, user_id: UUID, *, allow_lab_override: bool = False) -> ResolvedLlmConfig:
    settings = get_settings()
    user_row = (
        await db.execute(
            select(User.email, User.allow_lab_llm, User.role, User.preferences_json).where(User.id == user_id)
        )
    ).first()
    if allow_lab_override:
        lab_allowed = True
    elif user_row:
        lab_allowed = is_email_allowed_for_lab_llm(
            user_row.email,
            allow_lab_llm=user_row.allow_lab_llm,
            role=user_row.role,
            preferences_json=user_row.preferences_json,
        )
    else:
        lab_allowed = is_email_allowed_for_lab_llm(None)

    cfg = (
        await db.execute(
            select(UserAiConfig)
            .where(UserAiConfig.user_id == user_id, UserAiConfig.is_active.is_(True))
            .order_by(UserAiConfig.updated_at.desc())
        )
    ).scalars().first()
    if cfg:
        api_key = decrypt_secret(cfg.encrypted_api_key) if cfg.encrypted_api_key else None
        base_url = cfg.base_url
        if cfg.provider == "openai_compatible":
            default_base = (settings.default_llm_base_url or "").rstrip("/")
            target_base = (base_url or "").rstrip("/")
            if not lab_allowed and (not target_base or target_base == default_base) and not api_key:
                return ResolvedLlmConfig(
                    provider="deterministic",
                    model_fast="deterministic_fallback",
                    model_deep="deterministic_fallback",
                    embedding_model="deterministic_fallback",
                    api_key=None,
                    base_url=None,
                    monthly_budget_usd=Decimal("0.00"),
                )
            if lab_allowed:
                base_url = base_url or settings.default_llm_base_url
                api_key = api_key or settings.default_llm_api_key or None
        elif cfg.provider == "ollama" and not base_url:
            base_url = settings.ollama_base_url
        return ResolvedLlmConfig(
            provider=cfg.provider,
            model_fast=cfg.model_fast,
            model_deep=cfg.model_deep,
            embedding_model=cfg.embedding_model or settings.default_embedding_model,
            api_key=api_key,
            base_url=base_url,
            monthly_budget_usd=cfg.monthly_budget_usd,
        )

    if not lab_allowed:
        return ResolvedLlmConfig(
            provider="deterministic",
            model_fast="deterministic_fallback",
            model_deep="deterministic_fallback",
            embedding_model="deterministic_fallback",
            api_key=None,
            base_url=None,
            monthly_budget_usd=Decimal("0.00"),
        )

    provider = settings.default_llm_provider
    env_key = {
        "openai": settings.openai_api_key,
        "gemini": settings.gemini_api_key,
        "anthropic": settings.anthropic_api_key,
        "openai_compatible": settings.default_llm_api_key,
    }.get(provider, "")
    base_url = None
    if provider == "openai_compatible":
        base_url = settings.default_llm_base_url
    elif provider == "ollama":
        base_url = settings.ollama_base_url
    return ResolvedLlmConfig(
        provider=provider,
        model_fast=settings.default_model_fast,
        model_deep=settings.default_model_deep,
        embedding_model=settings.default_embedding_model,
        api_key=env_key or None,
        base_url=base_url,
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


def _fit_768(raw_vec: list[float]) -> list[float]:
    if len(raw_vec) < 768:
        return list(raw_vec) + [0.0] * (768 - len(raw_vec))
    if len(raw_vec) > 768:
        return list(raw_vec[:768])
    return list(raw_vec)


async def generate_embeddings_batch(
    db: AsyncSession,
    user_id: UUID,
    texts: list[str],
    *,
    batch_size: int = 16,
    allow_system_embed: bool = False,
) -> tuple[list[list[float]], str]:
    """Generate 768-dim embeddings in chunks (default 16 for ONNX INT8 :8005) with fallback."""
    if not texts:
        return [], "none"
    cfg = await resolve_user_llm_config(db, user_id, allow_lab_override=allow_system_embed)
    if (
        (not cfg.api_key and cfg.provider not in ("ollama",))
        or (cfg.provider == "deterministic")
        or (cfg.provider == "openai_compatible" and not cfg.base_url)
    ):
        return [deterministic_embed_768(t) for t in texts], "deterministic_fallback"

    start = time.perf_counter()
    vectors: list[list[float]] = []
    total_prompt_tokens = 0
    step = max(1, min(32, int(batch_size)))
    try:
        for i in range(0, len(texts), step):
            chunk = [t[:1200] if (t and t.strip()) else "empty" for t in texts[i : i + step]]
            if cfg.provider == "openai_compatible" and cfg.base_url:
                headers = {"X-Client-App": "hiredot"}
                if cfg.api_key:
                    headers["Authorization"] = f"Bearer {cfg.api_key}"
                async with httpx.AsyncClient(timeout=60.0) as client:
                    resp = await client.post(
                        f"{cfg.base_url.rstrip('/')}/embeddings",
                        headers=headers,
                        json={"model": cfg.embedding_model, "input": chunk},
                    )
                    resp.raise_for_status()
                    payload = resp.json()
                ordered = sorted(payload.get("data", []), key=lambda item: item.get("index", 0))
                if len(ordered) != len(chunk):
                    raise ValueError("Embedding response count mismatch")
                vectors.extend(_fit_768(item["embedding"]) for item in ordered)
                total_prompt_tokens += int((payload.get("usage") or {}).get("prompt_tokens", 0) or 0)
            else:
                kwargs: dict[str, Any] = {
                    "model": _litellm_model_name(cfg.provider, cfg.embedding_model),
                    "input": chunk,
                }
                if cfg.api_key:
                    kwargs["api_key"] = cfg.api_key
                if cfg.base_url:
                    kwargs["api_base"] = cfg.base_url
                resp = await litellm.aembedding(**kwargs)
                if len(resp.data) != len(chunk):
                    raise ValueError("Embedding response count mismatch")
                vectors.extend(_fit_768(item["embedding"]) for item in resp.data)
                usage = getattr(resp, "usage", None)
                total_prompt_tokens += int(getattr(usage, "prompt_tokens", 0) or 0)

        await log_ai_usage(
            db,
            user_id=user_id,
            feature="embedding",
            provider=cfg.provider,
            model=cfg.embedding_model,
            prompt_tokens=total_prompt_tokens,
            completion_tokens=0,
            latency_ms=int((time.perf_counter() - start) * 1000),
            status="success",
        )
        return vectors, cfg.embedding_model
    except Exception as exc:
        await log_ai_usage(
            db,
            user_id=user_id,
            feature="embedding",
            provider=cfg.provider,
            model=cfg.embedding_model,
            prompt_tokens=0,
            completion_tokens=0,
            latency_ms=int((time.perf_counter() - start) * 1000),
            status="error",
            error_code=type(exc).__name__[:64],
        )
        return [deterministic_embed_768(t) for t in texts], "deterministic_fallback"


async def generate_embedding(db: AsyncSession, user_id: UUID, text: str) -> list[float]:
    vecs, _model = await generate_embeddings_batch(db, user_id, [text])
    return vecs[0] if vecs else deterministic_embed_768(text)


async def call_structured_llm(
    db: AsyncSession,
    *,
    user_id: UUID,
    feature: str,
    system_prompt: str,
    user_prompt: str,
    schema_cls: type[T],
    json_schema: dict[str, Any] | None = None,
    use_deep: bool = False,
    temperature: float | None = None,
    max_tokens: int | None = None,
    allow_onboarding_parse_override: bool = False,
    completion_fn: Any = None,
) -> tuple[T | None, str, dict]:
    """Invoke LiteLLM with Redis fairness lock, rag_mode=off, GBNF json_schema, and 1 self-healing retry."""
    settings = get_settings()
    cfg = await resolve_user_llm_config(db, user_id, allow_lab_override=allow_onboarding_parse_override)
    await check_monthly_budget(db, user_id, cfg.monthly_budget_usd)

    selected_model = cfg.model_deep if use_deep else cfg.model_fast
    default_temp, default_max_tok = FEATURE_GENERATION_DEFAULTS.get(feature, (0.1, 480))
    temp = default_temp if temperature is None else temperature
    max_tok = default_max_tok if max_tokens is None else max_tokens

    if completion_fn is None:
        if cfg.provider == "deterministic":
            return None, "deterministic_fallback", {"fallback": "deterministic_provider"}
        if not cfg.api_key and cfg.provider not in ("ollama",):
            return None, "deterministic_fallback", {"fallback": "no_api_key"}

    effective_schema = json_schema if json_schema is not None else _inline_json_schema(schema_cls)
    if cfg.provider in ("openai", "openai_compatible", "openrouter"):
        response_format: dict[str, Any] = {
            "type": "json_schema",
            "json_schema": {
                "name": schema_cls.__name__,
                "strict": True,
                "schema": effective_schema,
            },
        }
    else:
        response_format = {"type": "json_object"}

    start = time.perf_counter()
    total_pt = 0
    total_ct = 0
    attempts = 0
    current_model = selected_model
    messages: list[dict[str, Any]] = [
        {"role": "system", "content": system_prompt},
        {"role": "user", "content": user_prompt},
    ]

    try:
        caller = completion_fn or litellm.acompletion
        async with acquire_llm_slot(enabled=(completion_fn is None)):
            last_raw = ""
            for attempt in range(2):
                attempts = attempt + 1
                attempt_model = selected_model if attempt == 0 else cfg.model_fast
                current_model = attempt_model
                kwargs: dict[str, Any] = {
                    "model": _litellm_model_name(cfg.provider, attempt_model),
                    "messages": messages,
                    "temperature": temp if attempt == 0 else 0.0,
                    "max_tokens": max_tok,
                    "response_format": response_format,
                }
                if completion_fn is None:
                    kwargs["timeout"] = settings.llm_request_timeout_seconds
                    kwargs["extra_headers"] = {"X-RAG-Mode": "off", "X-Client-App": "hiredot"}
                    kwargs["extra_body"] = {"rag_mode": "off"}
                if cfg.api_key:
                    kwargs["api_key"] = cfg.api_key
                if cfg.base_url:
                    kwargs["api_base"] = cfg.base_url

                resp = await caller(**kwargs)
                raw_content = resp.choices[0].message.content
                last_raw = raw_content if isinstance(raw_content, str) else json.dumps(raw_content)
                usage = getattr(resp, "usage", None)
                total_pt += int(getattr(usage, "prompt_tokens", 0) or 0)
                total_ct += int(getattr(usage, "completion_tokens", 0) or 0)

                try:
                    parsed_dict = (
                        json.loads(_extract_json_str(raw_content))
                        if isinstance(raw_content, str)
                        else raw_content
                    )
                    validated = schema_cls.model_validate(parsed_dict)
                    latency_ms = int((time.perf_counter() - start) * 1000)
                    await log_ai_usage(
                        db,
                        user_id=user_id,
                        feature=feature,
                        provider=cfg.provider,
                        model=attempt_model,
                        prompt_tokens=total_pt,
                        completion_tokens=total_ct,
                        latency_ms=latency_ms,
                        status="success",
                    )
                    return (
                        validated,
                        attempt_model,
                        {
                            "prompt_tokens": total_pt,
                            "completion_tokens": total_ct,
                            "latency_ms": latency_ms,
                            "attempts": attempts,
                        },
                    )
                except Exception as val_exc:
                    if attempt == 0:
                        messages = [
                            {"role": "system", "content": system_prompt},
                            {"role": "user", "content": user_prompt},
                            {"role": "assistant", "content": last_raw[:1200]},
                            {
                                "role": "user",
                                "content": (
                                    f"Your previous JSON failed validation: {str(val_exc)[:350]}. "
                                    "Output ONLY one valid JSON object matching the exact schema, no markdown fences."
                                ),
                            },
                        ]
                        continue
                    raise val_exc
    except Exception as exc:
        latency_ms = int((time.perf_counter() - start) * 1000)
        await log_ai_usage(
            db,
            user_id=user_id,
            feature=feature,
            provider=cfg.provider,
            model=current_model,
            prompt_tokens=total_pt,
            completion_tokens=total_ct,
            latency_ms=latency_ms,
            status="error",
            error_code=type(exc).__name__[:64],
        )
        return None, "deterministic_fallback", {"fallback": str(exc), "attempts": attempts}
