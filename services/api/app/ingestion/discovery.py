"""Phase 16 High-Relevance, Zero-Waste Smart Discovery Engine (Taxonomy Expansion + Cluster Cache + Direct ATS First)."""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import UTC, datetime
import hashlib
import json
import re
import time
from typing import Any
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.calibration import build_job_embedding_text
from app.ai.llm_router import generate_embeddings_batch
from app.ai.pipeline import _profile_to_text
from app.core.rate_limit import get_redis
from app.ingestion.ats_bridge_client import AtsBridgeClient
from app.ingestion.deduplicator import IncomingJobPayload, upsert_canonical_job
from app.ingestion.domain_ats_registry import get_direct_ats_scan_targets
from app.ingestion.jobspy_adapter import ScrapeRequest, run_jobspy_ingestion
from app.ingestion.discovery_planner import build_resume_discovery_plan
from app.ingestion.role_taxonomy import cluster_cache_key, detect_domain_bucket, expand_role_queries
from app.models.jobs import CanonicalJob
from app.models.profile import CandidateProfile

CLUSTER_CACHE_SECONDS = 12 * 3600  # 12h shared cluster cache
COOLDOWN_SECONDS = 6 * 3600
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
    blob = " ".join([*(locations or []), query or ""]).lower()
    if any(k in blob for k in _INDIA_KEYWORDS):
        return "IN", ["naukri", "indeed", "linkedin"], "India"
    if any(k in blob for k in _MENA_KEYWORDS):
        return "MENA", ["bayt", "indeed", "linkedin"], "UAE"
    if any(k in blob for k in _UK_KEYWORDS):
        return "UK", ["indeed", "linkedin", "glassdoor"], "UK"
    for kws, country in _EU_COUNTRY_MAP:
        if any(k in blob for k in kws):
            return "EU", ["indeed", "linkedin", "glassdoor"], country
    if "remote" in blob and not any(k in blob for k in ("us", "usa", "united states")):
        return "GLOBAL", ["indeed", "linkedin"], "USA"
    return "US", ["indeed", "linkedin", "glassdoor"], "USA"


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
    cluster_cache_hit: bool = False
    direct_ats_scanned: list[str] = field(default_factory=list)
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
            "cluster_cache_hit": self.cluster_cache_hit,
            "direct_ats_scanned": self.direct_ats_scanned,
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
    limit: int = 160,
) -> int:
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


async def _scan_direct_ats_for_bucket(
    db: AsyncSession,
    bucket: str,
    summary: DiscoverySummary,
    *,
    limit_boards: int = 2,
    limit_jobs: int = 12,
) -> None:
    targets = get_direct_ats_scan_targets(bucket, limit=limit_boards)
    if not targets:
        return
    bridge = AtsBridgeClient()
    for t in targets:
        try:
            res = await bridge.scan_company(
                name=t["name"],
                careers_url=t["careers_url"],
                provider=t.get("ats_provider"),
                limit=limit_jobs,
            )
            jobs = res.get("jobs") or []
            summary.direct_ats_scanned.append(t["name"])
            summary.jobs_found += len(jobs)
            for item in jobs:
                url = str(item.get("url") or "").strip()
                title = str(item.get("title") or "").strip()
                if not url or not title:
                    continue
                loc = str(item.get("location") or "")
                wm = "remote" if "remote" in loc.lower() else ("hybrid" if "hybrid" in loc.lower() else "onsite")
                up = await upsert_canonical_job(
                    db,
                    IncomingJobPayload(
                        title=title,
                        company_name=t["name"],
                        company_domain=t.get("domain"),
                        source_url=url,
                        source_type="ats_direct",
                        description_raw=str(item.get("description") or f"{title} at {t['name']} {loc}"),
                        location_raw=loc or None,
                        work_mode=wm,
                        external_id=item.get("external_id"),
                        ats_provider=res.get("provider") or t.get("ats_provider"),
                    ),
                    bridge=bridge,
                )
                if up.created:
                    summary.jobs_new += 1
                else:
                    summary.jobs_deduped += 1
            await db.commit()
        except Exception as exc:
            summary.warnings.append(f"ATS {t['name']}: {exc}")


async def run_demand_discovery(
    db: AsyncSession,
    *,
    user_id: UUID,
    queries: list[str],
    location: str = "",
    is_remote: bool | None = None,
    results_wanted: int = 20,
    hours_old: int = 336,
    force: bool = False,
    bucket: str | None = None,
    cluster_slug: str | None = None,
    scrape_fn: Any = None,
) -> DiscoverySummary:
    redis = get_redis()
    loc_clean = (location or "").strip()
    region, sites, country_indeed = resolve_region_and_boards([loc_clean], " ".join(queries))
    summary = DiscoverySummary(region=region, boards_used=list(sites))

    # 12h shared cluster cache check: if warm and >=15 live jobs exist in DB, skip scraping completely!
    if cluster_slug and not force:
        ckey = cluster_cache_key(cluster_slug, region)
        cached = await redis.get(ckey)
        if cached:
            live_cnt = int((await db.execute(select(func.count(CanonicalJob.id)).where(CanonicalJob.status == "live"))).scalar_one() or 0)
            if live_cnt >= 15:
                summary.cluster_cache_hit = True
                summary.queries_skipped_cooldown = list(queries)
                return summary

    # Step 1: Zero-cost Direct ATS boards first (only on real live runs, skipped in mocked unit tests)
    if bucket and scrape_fn is None:
        await _scan_direct_ats_for_bucket(db, bucket, summary, limit_boards=2, limit_jobs=12)

    # Step 2: Expanded focused queries across region-appropriate JobSpy boards
    clean_queries: list[str] = []
    seen_q: set[str] = set()
    for q in queries:
        qc = re.sub(r"\s+", " ", (q or "")).strip()
        if len(qc) >= 2 and qc.lower() not in seen_q:
            seen_q.add(qc.lower())
            clean_queries.append(qc)
        if len(clean_queries) >= 5:
            break

    for q in clean_queries:
        cd_key = cooldown_redis_key(q, loc_clean)
        if not force and await redis.get(cd_key):
            summary.queries_skipped_cooldown.append(q)
            continue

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
        await redis.set(cd_key, json.dumps({"ts": datetime.now(UTC).isoformat(), "found": outcome.jobs_found}), ex=COOLDOWN_SECONDS)

    summary.jobs_embedded = await embed_unembedded_live_jobs(db, user_id, limit=200)

    if cluster_slug and (summary.jobs_found > 0 or summary.jobs_new > 0):
        ckey = cluster_cache_key(cluster_slug, region)
        await redis.set(ckey, json.dumps({"ts": datetime.now(UTC).isoformat(), "found": summary.jobs_found}), ex=CLUSTER_CACHE_SECONDS)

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

    plan = await build_resume_discovery_plan(
        db,
        user_id=user_id,
        profile=profile,
        force=force,
        allow_llm=(scrape_fn is None),
    )
    bucket = plan.get("bucket") or detect_domain_bucket(
        getattr(profile, "domain", None),
        profile.target_roles,
        profile.skills_json,
        profile.headline,
    )
    cluster_slug = plan.get("cluster_slug") or bucket
    queries = list(plan.get("search_queries") or [])[:5]
    if not queries:
        cluster_slug, queries = expand_role_queries(
            domain=getattr(profile, "domain", None),
            target_roles=profile.target_roles,
            skills=profile.skills_json,
            headline=profile.headline,
            max_queries=5,
        )

    primary_loc = ""
    for loc in (profile.target_locations or []):
        lc = str(loc).strip()
        if lc and lc.lower() != "remote":
            primary_loc = lc
            break
    if not primary_loc:
        primary_loc = (
            plan.get("inferred_home_city")
            or str((getattr(profile, "contact_links_json", None) or {}).get("city") or "").strip()
            or plan.get("inferred_home_country")
            or ""
        )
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
        results_wanted=20,
        hours_old=336 if force else 72,
        force=force,
        bucket=bucket,
        cluster_slug=cluster_slug,
        scrape_fn=scrape_fn,
    )
