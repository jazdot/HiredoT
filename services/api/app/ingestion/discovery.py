"""Phase 15 Demand-Driven Universal Job Discovery Engine (Region-Aware Multi-Board + Cooldown + ONNX INT8 Embed)."""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import UTC, datetime
import hashlib
import json
import re
import time
from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.calibration import build_job_embedding_text
from app.ai.llm_router import generate_embeddings_batch
from app.ai.pipeline import _profile_to_text
from app.core.rate_limit import get_redis
from app.ingestion.jobspy_adapter import ScrapeRequest, run_jobspy_ingestion
from app.models.jobs import CanonicalJob
from app.models.profile import CandidateProfile

COOLDOWN_SECONDS = 6 * 3600  # 6-hour Redis cooldown per (query, location)
_USER_DISCOVER_TTL = 1800

_INDIA_KEYWORDS = (
    "bengaluru", "bangalore", "pune", "hyderabad", "chennai", "mumbai", "delhi",
    "new delhi", "noida", "gurgaon", "gurugram", "kochi", "cochin", "trivandrum",
    "thiruvananthapuram", "india", "ahmedabad", "kolkata", "coimbatore", "indore",
)
_MENA_KEYWORDS = (
    "dubai", "abu dhabi", "uae", "united arab emirates", "sharjah", "saudi",
    "riyadh", "jeddah", "qatar", "doha", "kuwait", "oman", "bahrain", "mena",
)
_UK_KEYWORDS = ("london", "uk", "united kingdom", "manchester", "edinburgh", "cambridge", "bristol")
_EU_COUNTRY_MAP = [
    (("berlin", "munich", "hamburg", "stuttgart", "germany", "frankfurt"), "Germany"),
    (("paris", "lyon", "france"), "France"),
    (("amsterdam", "netherlands", "eindhoven"), "Netherlands"),
    (("dublin", "ireland"), "Ireland"),
    (("stockholm", "gothenburg", "sweden"), "Sweden"),
    (("zurich", "switzerland"), "Switzerland"),
]


def resolve_region_and_boards(
    locations: list[str] | None = None,
    query: str = "",
) -> tuple[str, list[str], str]:
    """Return (region_code, jobspy_sites, country_indeed) for any location/query."""
    blob = " ".join([*(locations or []), query or ""]).lower()
    if any(k in blob for k in _INDIA_KEYWORDS):
        return "IN", ["naukri", "linkedin", "indeed"], "India"
    if any(k in blob for k in _MENA_KEYWORDS):
        return "MENA", ["bayt", "linkedin", "indeed"], "UAE"
    if any(k in blob for k in _UK_KEYWORDS):
        return "UK", ["linkedin", "indeed", "glassdoor"], "UK"
    for kws, country in _EU_COUNTRY_MAP:
        if any(k in blob for k in kws):
            return "EU", ["linkedin", "indeed", "glassdoor"], country
    if "remote" in blob and not any(k in blob for k in ("us", "usa", "united states")):
        return "GLOBAL", ["linkedin", "indeed"], "USA"
    return "US", ["linkedin", "indeed", "glassdoor"], "USA"


def _norm_key_part(val: str) -> str:
    return re.sub(r"\s+", " ", (val or "").strip().lower())


def cooldown_redis_key(query: str, location: str) -> str:
    raw = f"{_norm_key_part(query)}|{_norm_key_part(location)}"
    return f"hiredot:discover:cooldown:{hashlib.sha1(raw.encode('utf-8')).hexdigest()[:16]}"


async def set_user_discovery_status(user_id: UUID | str, payload: dict[str, Any]) -> None:
    redis = get_redis()
    key = f"hiredot:user:{user_id}:discover_task"
    data = {"updated_at": time.time(), **payload}
    await redis.set(key, json.dumps(data), ex=_USER_DISCOVER_TTL)


async def get_user_discovery_status(user_id: UUID | str) -> dict[str, Any] | None:
    redis = get_redis()
    raw = await redis.get(f"hiredot:user:{user_id}:discover_task")
    if not raw:
        return None
    try:
        return json.loads(raw)
    except Exception:
        return None


@dataclass
class DiscoverySummary:
    queries_run: list[str] = field(default_factory=list)
    queries_skipped_cooldown: list[str] = field(default_factory=list)
    boards_used: list[str] = field(default_factory=list)
    region: str = "GLOBAL"
    jobs_found: int = 0
    jobs_new: int = 0
    jobs_deduped: int = 0
    jobs_embedded: int = 0
    errors: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return {
            "queries_run": self.queries_run,
            "queries_skipped_cooldown": self.queries_skipped_cooldown,
            "boards_used": self.boards_used,
            "region": self.region,
            "jobs_found": self.jobs_found,
            "jobs_new": self.jobs_new,
            "jobs_deduped": self.jobs_deduped,
            "jobs_embedded": self.jobs_embedded,
            "errors": self.errors,
            "warnings": self.warnings,
        }


async def embed_unembedded_live_jobs(
    db: AsyncSession,
    user_id: UUID,
    *,
    limit: int = 80,
) -> int:
    """Batch-embed live jobs missing a 768-dim vector via ONNX INT8 (embed.service :8005)."""
    rows = (
        await db.execute(
            select(CanonicalJob)
            .where(CanonicalJob.status == "live", CanonicalJob.embedding.is_(None))
            .order_by(CanonicalJob.first_seen_at.desc())
            .limit(limit)
        )
    ).scalars().all()
    if not rows:
        return 0
    texts = [
        build_job_embedding_text(j.title, j.work_mode, j.location_raw, j.description_raw)
        for j in rows
    ]
    vecs, _model = await generate_embeddings_batch(db, user_id, texts, allow_system_embed=True)
    for j, vec in zip(rows, vecs):
        j.embedding = vec
    await db.commit()
    return len(rows)


async def run_demand_discovery(
    db: AsyncSession,
    *,
    user_id: UUID,
    queries: list[str],
    location: str = "",
    is_remote: bool | None = None,
    results_wanted: int = 15,
    hours_old: int = 168,
    force: bool = False,
    scrape_fn: Any = None,
) -> DiscoverySummary:
    """Discover real live jobs across region-appropriate boards with 6h cooldown & board isolation."""
    redis = get_redis()
    loc_clean = (location or "").strip()
    region, sites, country_indeed = resolve_region_and_boards([loc_clean], " ".join(queries))
    summary = DiscoverySummary(region=region, boards_used=list(sites))

    clean_queries: list[str] = []
    seen_q: set[str] = set()
    for q in queries:
        qc = re.sub(r"\s+", " ", (q or "")).strip()
        if len(qc) >= 2 and qc.lower() not in seen_q:
            seen_q.add(qc.lower())
            clean_queries.append(qc)
        if len(clean_queries) >= 3:
            break

    for q in clean_queries:
        cd_key = cooldown_redis_key(q, loc_clean)
        if not force and await redis.get(cd_key):
            summary.queries_skipped_cooldown.append(q)
            continue

        # Run boards one at a time via run_jobspy_ingestion (cleanly isolates 429/timeout per board)
        req = ScrapeRequest(
            site_names=sites,
            search_term=q,
            location=loc_clean,
            country_indeed=country_indeed,
            results_wanted=results_wanted,
            hours_old=hours_old,
            is_remote=is_remote,
        )
        outcome = await run_jobspy_ingestion(db, req, scrape_fn=scrape_fn)
        summary.queries_run.append(q)
        summary.jobs_found += outcome.jobs_found
        summary.jobs_new += outcome.jobs_new
        summary.jobs_deduped += outcome.jobs_deduped
        summary.errors.extend(outcome.errors)
        summary.warnings.extend(outcome.warnings)

        # Only set 6h cooldown if we attempted the query (even partial results prevent hammering)
        await redis.set(cd_key, json.dumps({"ts": datetime.now(UTC).isoformat(), "found": outcome.jobs_found}), ex=COOLDOWN_SECONDS)

    summary.jobs_embedded = await embed_unembedded_live_jobs(db, user_id, limit=120)
    return summary


async def discover_for_user_profile(
    db: AsyncSession,
    user_id: UUID,
    *,
    force: bool = False,
    scrape_fn: Any = None,
) -> DiscoverySummary:
    profile = (
        await db.execute(select(CandidateProfile).where(CandidateProfile.user_id == user_id))
    ).scalar_one_or_none()
    if not profile:
        return DiscoverySummary()

    # Build top 2 clean role queries (never phone numbers or blank strings)
    queries: list[str] = []
    for r in (profile.target_roles or []):
        rc = str(r).strip()
        if rc and rc.lower() not in {x.lower() for x in queries}:
            queries.append(rc)
        if len(queries) >= 2:
            break
    if not queries and profile.headline:
        queries = [profile.headline.strip()]

    primary_loc = ""
    for loc in (profile.target_locations or []):
        lc = str(loc).strip()
        if lc and lc.lower() != "remote":
            primary_loc = lc
            break
    is_remote = True if (not primary_loc and any(str(w).lower() == "remote" for w in (profile.work_modes or []))) else None

    if profile.profile_embedding is None:
        vecs, _ = await generate_embeddings_batch(db, user_id, [_profile_to_text(profile)], allow_system_embed=True)
        if vecs:
            profile.profile_embedding = vecs[0]
            await db.commit()

    return await run_demand_discovery(
        db,
        user_id=user_id,
        queries=queries,
        location=primary_loc,
        is_remote=is_remote,
        results_wanted=15,
        hours_old=168,
        force=force,
        scrape_fn=scrape_fn,
    )
