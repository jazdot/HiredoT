"""JobSpy integration with Redis rate-limiting, proxy rotation, circuit breaker, and telemetry."""
import asyncio
from dataclasses import dataclass, field
from datetime import UTC, datetime
import random
from typing import Any

from jobspy import scrape_jobs
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.rate_limit import check_rate_limit, get_redis
from app.ingestion.ats_bridge_client import AtsBridgeClient
from app.ingestion.deduplicator import IncomingJobPayload, upsert_canonical_job
from app.models.jobs import IngestionRun

# Per-board conservative rate limits (max calls per 60s window)
BOARD_RATE_LIMITS: dict[str, int] = {
    "glassdoor": 45,  # <= 1.5 req/s burst guard
    "linkedin": 30,
    "indeed": 60,
    "naukri": 45,
    "bayt": 45,
    "seek": 45,
    "zip_recruiter": 45,
    "hellowork": 45,
    "bdjobs": 45,
}
CIRCUIT_FAILURE_THRESHOLD = 3
CIRCUIT_COOLDOWN_SECONDS = 300


@dataclass
class ScrapeRequest:
    site_names: list[str]
    search_term: str
    location: str = ""
    country_indeed: str = "USA"
    results_wanted: int = 20
    hours_old: int = 48
    is_remote: bool | None = None


@dataclass
class ScrapeOutcome:
    run_id: str
    jobs_found: int = 0
    jobs_new: int = 0
    jobs_deduped: int = 0
    errors: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)


def _proxy_list() -> list[str]:
    raw = get_settings().jobspy_proxies.strip()
    if not raw:
        return []
    return [p.strip() for p in raw.split(",") if p.strip()]


async def is_circuit_open(site: str) -> bool:
    redis = get_redis()
    return bool(await redis.get(f"cb:jobspy:{site}:open"))


async def record_board_failure(site: str, reason: str) -> bool:
    """Increment failure count; return True if circuit breaker tripped open."""
    redis = get_redis()
    fail_key = f"cb:jobspy:{site}:failures"
    count = await redis.incr(fail_key)
    await redis.expire(fail_key, CIRCUIT_COOLDOWN_SECONDS)
    if count >= CIRCUIT_FAILURE_THRESHOLD or "429" in reason or "rate limit" in reason.lower():
        await redis.set(f"cb:jobspy:{site}:open", "1", ex=CIRCUIT_COOLDOWN_SECONDS)
        return True
    return False


async def reset_board_circuit(site: str) -> None:
    redis = get_redis()
    await redis.delete(f"cb:jobspy:{site}:failures", f"cb:jobspy:{site}:open")


def _clean_cell(val: Any, default: str = "") -> str:
    if val is None:
        return default
    s = str(val).strip()
    if not s or s.lower() in ("nan", "none", "nat"):
        return default
    return s


def _infer_work_mode(row: dict[str, Any]) -> str:
    if row.get("is_remote"):
        return "remote"
    text = f"{row.get('location', '')} {row.get('title', '')}".lower()
    if "hybrid" in text:
        return "hybrid"
    if "remote" in text:
        return "remote"
    return "onsite"


async def run_jobspy_ingestion(
    db: AsyncSession,
    req: ScrapeRequest,
    bridge: AtsBridgeClient | None = None,
    scrape_fn: Any = None,
) -> ScrapeOutcome:
    """Execute rate-limited, circuit-broken JobSpy ingestion and record IngestionRun telemetry."""
    now = datetime.now(UTC)
    run = IngestionRun(
        source_type="jobspy:" + ",".join(req.site_names),
        query_params_json={
            "sites": req.site_names,
            "search_term": req.search_term,
            "location": req.location,
            "hours_old": req.hours_old,
        },
        started_at=now,
        status="running",
    )
    db.add(run)
    await db.flush()

    outcome = ScrapeOutcome(run_id=str(run.id))
    proxies = _proxy_list()
    scraper = scrape_fn or scrape_jobs
    bridge = bridge or AtsBridgeClient()

    for site in req.site_names:
        if await is_circuit_open(site):
            outcome.warnings.append(f"Circuit breaker open for {site}; skipping")
            continue

        max_per_min = BOARD_RATE_LIMITS.get(site, 30)
        allowed, _ = await check_rate_limit(f"jobspy:{site}", max_per_min, 60)
        if not allowed:
            outcome.warnings.append(f"Rate limit exceeded for {site}; deferred")
            continue

        if site == "linkedin":
            await asyncio.sleep(random.uniform(0.05, 0.25))

        try:
            kwargs: dict[str, Any] = {
                "site_name": [site],
                "search_term": req.search_term,
                "location": req.location,
                "results_wanted": req.results_wanted,
                "hours_old": req.hours_old,
                "country_indeed": req.country_indeed,
            }
            if req.is_remote is not None:
                kwargs["is_remote"] = req.is_remote
            if proxies:
                kwargs["proxies"] = proxies

            df = await asyncio.to_thread(scraper, **kwargs)
            await reset_board_circuit(site)
        except Exception as exc:
            err_msg = f"{site}: {exc}"
            outcome.errors.append(err_msg)
            tripped = await record_board_failure(site, err_msg)
            if tripped:
                outcome.warnings.append(f"Circuit breaker tripped for {site}")
            continue

        if df is None or len(df) == 0:
            continue

        records = df.to_dict(orient="records") if hasattr(df, "to_dict") else list(df)
        outcome.jobs_found += len(records)

        for row in records:
            url = str(row.get("job_url_direct") or row.get("job_url") or "").strip()
            title = str(row.get("title") or "").strip()
            if not url or not title:
                continue
            company_name = _clean_cell(row.get("company"), "Unknown Company")
            loc = _clean_cell(row.get("location"), req.location or "")
            country = _clean_cell(row.get("country"), req.country_indeed or "") or None
            desc = _clean_cell(row.get("description"), f"{title} at {company_name}" + (f" — {loc}" if loc else ""))
            source_type = "ats_direct" if row.get("job_url_direct") and "linkedin.com" not in url else site

            payload = IncomingJobPayload(
                title=title,
                company_name=company_name,
                source_url=url,
                source_type=source_type,
                description_raw=desc,
                location_raw=loc,
                location_country=country,
                work_mode=_infer_work_mode(row),
                salary_min=int(row["min_amount"]) if row.get("min_amount") and str(row["min_amount"]) != "nan" else None,
                salary_max=int(row["max_amount"]) if row.get("max_amount") and str(row["max_amount"]) != "nan" else None,
                salary_currency=_clean_cell(row.get("currency"))[:8] or None,
                external_id=str(row.get("id") or "") or None,
                raw_metadata_json={"site": site, "job_type": str(row.get("job_type") or "")},
            )
            res = await upsert_canonical_job(db, payload, bridge=bridge)
            if res.created:
                outcome.jobs_new += 1
            elif res.deduped:
                outcome.jobs_deduped += 1

    run.finished_at = datetime.now(UTC)
    run.jobs_found = outcome.jobs_found
    run.jobs_new = outcome.jobs_new
    run.jobs_deduped = outcome.jobs_deduped
    run.errors_json = outcome.errors
    run.warnings_json = outcome.warnings
    run.status = "completed_with_errors" if outcome.errors else "completed"
    await db.commit()
    return outcome
