"""3-Stage Canonical Job Deduplicator with 64-bit SimHash and direct-ATS promotion."""
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
import hashlib
import re
from urllib.parse import urlparse

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.ingestion.ats_bridge_client import AtsBridgeClient
from app.models.jobs import CanonicalJob, Company, JobSource

PRIORITY_SOURCE_TYPES = {"employer", "ats_direct"}
_TOKEN_RE = re.compile(r"[a-z0-9]{2,}")
_SPACE_RE = re.compile(r"\s+")
_TITLE_NOISE_RE = re.compile(r"[^\w\s+#.]")


def normalize_title(title: str) -> str:
    cleaned = _TITLE_NOISE_RE.sub(" ", title.lower())
    return _SPACE_RE.sub(" ", cleaned).strip()[:300]


def slugify_company(name: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", name.strip().lower()).strip("-")
    return slug[:160] or "unknown-company"


def compute_simhash(text: str) -> int:
    """Compute signed 64-bit SimHash over word/shingle tokens."""
    tokens = _TOKEN_RE.findall((text or "").lower())
    if not tokens:
        return 0
    weights = [0] * 64
    shingles = tokens + [f"{tokens[i]}_{tokens[i+1]}" for i in range(len(tokens) - 1)]
    for tok in shingles:
        digest = hashlib.blake2b(tok.encode("utf-8"), digest_size=8).digest()
        val = int.from_bytes(digest, "big", signed=False)
        for bit in range(64):
            weights[bit] += 1 if (val >> bit) & 1 else -1
    fp = 0
    for bit in range(64):
        if weights[bit] > 0:
            fp |= 1 << bit
    # Convert unsigned 64-bit to signed PostgreSQL BIGINT
    return fp - (1 << 64) if fp >= (1 << 63) else fp


def hamming_distance_64(a: int | None, b: int | None) -> int:
    if a is None or b is None:
        return 64
    ua = a & ((1 << 64) - 1)
    ub = b & ((1 << 64) - 1)
    return (ua ^ ub).bit_count()


def sha256_url(url: str) -> str:
    return hashlib.sha256(url.encode("utf-8")).hexdigest()


def fallback_normalize_url(url: str) -> str:
    parsed = urlparse(url.strip())
    if not parsed.scheme or not parsed.netloc:
        return url.strip()
    return f"https://{parsed.netloc.lower()}{parsed.path.rstrip('/')}" + (
        f"?{parsed.query}" if parsed.query else ""
    )


@dataclass
class IncomingJobPayload:
    title: str
    company_name: str
    source_url: str
    source_type: str
    description_raw: str
    location_raw: str | None = None
    location_country: str | None = None
    work_mode: str = "onsite"
    min_exp_years: int | None = None
    max_exp_years: int | None = None
    salary_min: int | None = None
    salary_max: int | None = None
    salary_currency: str | None = None
    external_id: str | None = None
    company_domain: str | None = None
    ats_provider: str | None = None
    ats_board_token: str | None = None
    is_employer_direct: bool = False
    raw_metadata_json: dict = field(default_factory=dict)
    embedding: list[float] | None = None


@dataclass
class DedupResult:
    canonical_job: CanonicalJob
    created: bool
    deduped: bool
    reposted: bool


async def get_or_create_company(
    db: AsyncSession,
    name: str,
    domain: str | None = None,
    ats_provider: str | None = None,
    ats_board_token: str | None = None,
) -> Company:
    slug = slugify_company(name)
    company = (await db.execute(select(Company).where(Company.slug == slug))).scalar_one_or_none()
    if company:
        if domain and not company.domain:
            company.domain = domain
        if ats_provider and not company.ats_provider:
            company.ats_provider = ats_provider
        if ats_board_token and not company.ats_board_token:
            company.ats_board_token = ats_board_token
        return company

    company = Company(
        slug=slug,
        name=name.strip()[:255] or "Unknown Company",
        domain=domain,
        ats_provider=ats_provider,
        ats_board_token=ats_board_token,
    )
    db.add(company)
    await db.flush()
    return company


async def _attach_source(
    db: AsyncSession,
    canonical_job: CanonicalJob,
    payload: IncomingJobPayload,
    normalized_url: str,
    now: datetime,
) -> None:
    existing_source = (
        await db.execute(
            select(JobSource).where(
                JobSource.canonical_job_id == canonical_job.id,
                JobSource.source_type == payload.source_type,
                JobSource.source_url == normalized_url,
            )
        )
    ).scalar_one_or_none()
    if not existing_source:
        db.add(
            JobSource(
                canonical_job_id=canonical_job.id,
                source_type=payload.source_type,
                source_url=normalized_url,
                external_id=payload.external_id,
                scraped_at=now,
                raw_metadata_json=payload.raw_metadata_json,
            )
        )
    # Stage C: Promote direct ATS or employer URL over aggregator URLs
    if payload.source_type in PRIORITY_SOURCE_TYPES:
        canonical_job.direct_apply_url = normalized_url
        if payload.source_type == "employer":
            canonical_job.is_employer_direct = True
    flags = dict(canonical_job.trust_flags_json or {})
    sources = sorted(set(flags.get("source_types", []) + [payload.source_type]))
    flags["source_types"] = sources
    flags["has_direct_ats"] = bool(set(sources) & PRIORITY_SOURCE_TYPES)
    if payload.ats_provider:
        flags["ats_provider"] = payload.ats_provider
    canonical_job.trust_flags_json = flags


async def upsert_canonical_job(
    db: AsyncSession,
    payload: IncomingJobPayload,
    bridge: AtsBridgeClient | None = None,
    now: datetime | None = None,
) -> DedupResult:
    now = now or datetime.now(UTC)
    bridge = bridge or AtsBridgeClient()

    canonical_key = ""
    normalized_url = payload.source_url.strip()
    try:
        uk = await bridge.url_key(payload.source_url)
        normalized_url = uk.get("normalized_url") or normalized_url
        canonical_key = uk.get("canonical_key") or normalized_url
    except Exception:
        normalized_url = fallback_normalize_url(payload.source_url)
        canonical_key = normalized_url

    url_hash = sha256_url(canonical_key or normalized_url)
    company = await get_or_create_company(
        db,
        name=payload.company_name,
        domain=payload.company_domain,
        ats_provider=payload.ats_provider,
        ats_board_token=payload.ats_board_token,
    )

    # Stage A: Exact canonical URL hash match
    job = (
        await db.execute(
            select(CanonicalJob).where(CanonicalJob.canonical_url_hash == url_hash)
        )
    ).scalar_one_or_none()
    if job:
        job.last_verified_live_at = now
        if job.status == "expired":
            job.status = "live"
            job.repost_count_90d += 1
        await _attach_source(db, job, payload, normalized_url, now)
        await db.flush()
        return DedupResult(canonical_job=job, created=False, deduped=True, reposted=False)

    # Stage B: Company + Normalized Title + Country within 90 days + SimHash Hamming <= 6
    title_norm = normalize_title(payload.title)
    simhash = compute_simhash(payload.description_raw)
    cutoff_90d = now - timedelta(days=90)
    country = (payload.location_country or "").strip()[:64] or None

    candidates_stmt = select(CanonicalJob).where(
        CanonicalJob.company_id == company.id,
        CanonicalJob.title_normalized == title_norm,
        CanonicalJob.first_seen_at >= cutoff_90d,
    )
    if country is not None:
        candidates_stmt = candidates_stmt.where(CanonicalJob.location_country == country)

    candidates = (await db.execute(candidates_stmt)).scalars().all()
    matched_job: CanonicalJob | None = None
    for cand in candidates:
        if hamming_distance_64(cand.description_simhash, simhash) <= 6:
            matched_job = cand
            break

    if matched_job:
        reposted = False
        if (now - matched_job.first_seen_at) >= timedelta(days=7) or matched_job.status == "expired":
            matched_job.repost_count_90d += 1
            reposted = True
        matched_job.status = "live"
        matched_job.last_verified_live_at = now
        if payload.source_type in PRIORITY_SOURCE_TYPES:
            # Promote direct URL hash as primary canonical hash if no conflict
            existing_hash_conflict = (
                await db.execute(
                    select(CanonicalJob.id).where(CanonicalJob.canonical_url_hash == url_hash)
                )
            ).scalar_one_or_none()
            if not existing_hash_conflict:
                matched_job.canonical_url_hash = url_hash
        await _attach_source(db, matched_job, payload, normalized_url, now)
        if reposted:
            flags = dict(matched_job.trust_flags_json or {})
            flags["repost_count_90d"] = matched_job.repost_count_90d
            matched_job.trust_flags_json = flags
        await db.flush()
        return DedupResult(canonical_job=matched_job, created=False, deduped=True, reposted=reposted)

    # New Canonical Job
    job = CanonicalJob(
        company_id=company.id,
        canonical_url_hash=url_hash,
        direct_apply_url=normalized_url,
        title=payload.title.strip()[:300],
        title_normalized=title_norm,
        location_raw=payload.location_raw[:255] if payload.location_raw else None,
        location_country=country,
        work_mode=payload.work_mode or "onsite",
        min_exp_years=payload.min_exp_years,
        max_exp_years=payload.max_exp_years,
        salary_min=payload.salary_min,
        salary_max=payload.salary_max,
        salary_currency=payload.salary_currency,
        description_raw=payload.description_raw,
        description_simhash=simhash,
        embedding=payload.embedding,
        status="live",
        first_seen_at=now,
        last_verified_live_at=now,
        repost_count_90d=0,
        trust_flags_json={
            "source_types": [payload.source_type],
            "has_direct_ats": payload.source_type in PRIORITY_SOURCE_TYPES,
            **({"ats_provider": payload.ats_provider} if payload.ats_provider else {}),
        },
        is_employer_direct=payload.is_employer_direct or payload.source_type == "employer",
    )
    db.add(job)
    await db.flush()
    await _attach_source(db, job, payload, normalized_url, now)
    await db.flush()
    return DedupResult(canonical_job=job, created=True, deduped=False, reposted=False)
