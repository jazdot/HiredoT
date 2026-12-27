"""Phase 16 Single Canonical Match % & Relevance Engine (shared across Home, Feed & Evaluation Drawer)."""
from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime
from functools import lru_cache
import re
from typing import Any

from app.ai.geo import is_staffing_agency, locations_compatible, parse_location_tokens
from app.ai.llm_router import cosine_similarity
from app.ingestion.role_taxonomy import detect_domain_bucket, has_domain_anchor, has_domain_conflict
from app.models.jobs import CanonicalJob
from app.models.profile import CandidateProfile

_STOP_ROLE_WORDS = {
    "and", "the", "for", "with", "senior", "staff", "lead", "principal",
    "junior", "engineer", "engineering", "developer", "manager", "specialist",
    "system", "systems", "associate", "deputy", "software", "sr", "jr", "ii", "iii",
}

BEST_MATCH_MIN_PCT = 55


@dataclass
class CanonicalMatchResult:
    raw_score: float
    match_pct: int
    matched_skills: list[str]
    missing_skills: list[str]
    geo_status: str
    geo_label: str
    exp_status: str
    exp_gap_years: int
    is_agency: bool
    passes_best_match_gate: bool
    domain_bucket: str


def extract_profile_skills(profile: CandidateProfile) -> list[str]:
    out: list[str] = []
    seen: set[str] = set()
    for sk in profile.skills_json or []:
        name = sk.get("name", "") if isinstance(sk, dict) else str(sk)
        nl = name.strip()
        if len(nl) >= 2 and nl.lower() not in seen:
            seen.add(nl.lower())
            out.append(nl)
    return out


@lru_cache(maxsize=2048)
def _compiled_skill_re(sl: str) -> re.Pattern[str]:
    return re.compile(rf"(?<![a-z0-9]){re.escape(sl)}(?![a-z0-9])")


def _skill_in_text(skill: str, text_lower: str) -> bool:
    sl = skill.lower().strip()
    if not sl:
        return False
    if len(sl) <= 4 or sl.replace("+", "").replace("#", "").isalnum():
        if sl not in text_lower:
            return False
        return bool(_compiled_skill_re(sl).search(text_lower))
    return sl in text_lower


def _role_tokens(profile: CandidateProfile) -> set[str]:
    tokens: set[str] = set()
    for txt in [*(profile.target_roles or []), profile.headline or ""]:
        for tok in re.findall(r"[a-z0-9+#]{2,}", str(txt).lower()):
            if tok not in _STOP_ROLE_WORDS:
                tokens.add(tok)
    return tokens


def _extract_jd_missing_keywords(job_text: str, profile_skills_lower: set[str]) -> list[str]:
    candidates = [
        "Python", "C++", "Java", "Go", "Rust", "TypeScript", "React", "FastAPI",
        "Django", "PostgreSQL", "Redis", "Kafka", "Kubernetes", "Docker", "AWS",
        "Azure", "GCP", "Terraform", "Linux", "5G", "OpenRAN", "CAN", "CANoe",
        "CAPL", "AUTOSAR", "AAOS", "Android Auto", "CarPlay", "Automotive Ethernet",
        "HIL", "SIL", "ADAS", "ISO 26262", "ASPICE", "UDS", "QNX", "Embedded C",
        "PyTorch", "TensorFlow", "LLM", "RAG", "SQL", "Figma", "Design Systems",
        "Prototyping", "User Research", "Playwright", "Selenium", "Verilog", "RTL",
    ]
    tl = (job_text or "").lower()
    missing: list[str] = []
    for kw in candidates:
        if kw.lower() in profile_skills_lower:
            continue
        if _skill_in_text(kw, tl):
            missing.append(kw)
        if len(missing) >= 6:
            break
    return missing


def compute_canonical_match(
    job: CanonicalJob,
    profile: CandidateProfile,
    now: datetime | None = None,
    *,
    company_name: str = "",
    pre_bucket: str | None = None,
    pre_role_tokens: set[str] | None = None,
    pre_skills: list[str] | None = None,
) -> CanonicalMatchResult:
    """Single canonical match formula used identically across Home, Feed, and Evaluation Drawer."""
    now = now or datetime.now(UTC)
    skills = pre_skills if pre_skills is not None else extract_profile_skills(profile)
    role_tokens = pre_role_tokens if pre_role_tokens is not None else _role_tokens(profile)
    bucket = pre_bucket or detect_domain_bucket(
        getattr(profile, "domain", None),
        profile.target_roles,
        skills,
        profile.headline,
    )

    title_l = (job.title or "").lower()
    desc_l = (job.description_raw or "").lower()
    blob_l = f"{title_l} {desc_l}"

    # 1. Semantic vector similarity (0..1)
    vec_sim = 0.0
    if job.embedding is not None and profile.profile_embedding is not None:
        vec_sim = cosine_similarity(list(job.embedding), list(profile.profile_embedding))

    # 2. Skill & Title keyword overlap
    matched_skills = [sk for sk in skills if _skill_in_text(sk, blob_l)]
    skill_ratio = min(1.0, len(matched_skills) / max(1, min(len(skills), 4))) if skills else 0.0
    missing_skills = _extract_jd_missing_keywords(blob_l, {s.lower() for s in skills})

    title_hits = sum(1 for tok in role_tokens if _skill_in_text(tok, title_l)) if role_tokens else 0
    role_ratio = min(1.0, title_hits / max(1, min(len(role_tokens), 2))) if role_tokens else 0.0
    exact_role = any(
        len(str(r).strip()) >= 5 and str(r).strip().lower() in title_l
        for r in (profile.target_roles or [])
    )
    if exact_role:
        role_ratio = 1.0

    # Domain alignment gate (hard penalty for cross-domain noise like Flutter/UI/DevOps in Automotive!)
    conflict = has_domain_conflict(bucket, job.title or "", job.description_raw or "")
    anchored = has_domain_anchor(bucket, job.title or "", job.description_raw or "")

    kw_score = 0.62 * role_ratio + 0.38 * skill_ratio

    # 3. Normalized Geo Compatibility via geo.py (KA, India <-> Bengaluru!)
    wants_remote = not (profile.work_modes or []) or any(
        str(w).lower() == "remote" for w in (profile.work_modes or [])
    )
    eff_locs = list(profile.target_locations or [])
    if not eff_locs:
        clinks = getattr(profile, "contact_links_json", None) or {}
        cjson = getattr(profile, "contact_json", None) or {}
        dplan = getattr(profile, "discovery_plan_json", None) or {}
        for cand_loc in (
            clinks.get("city"),
            cjson.get("location"),
            ", ".join(x for x in [dplan.get("inferred_home_city"), dplan.get("inferred_home_country")] if x),
        ):
            if cand_loc and str(cand_loc).strip():
                eff_locs.append(str(cand_loc).strip())
                break
    geo_status, loc_score, geo_label = locations_compatible(
        eff_locs,
        job.location_raw,
        job.location_country,
        job.work_mode,
        wants_remote=wants_remote,
        user_work_modes=list(profile.work_modes or []),
    )

    # 4. Experience band check
    exp_gap = 0
    if profile.years_experience is not None and job.min_exp_years is not None:
        exp_gap = int(job.min_exp_years) - int(profile.years_experience)
    exp_status = "strong" if exp_gap <= 1 else ("stretch" if exp_gap <= 3 else "gap")

    # 5. Mild freshness boost + staffing agency demotion
    age_h = max(0.0, (now - job.first_seen_at).total_seconds() / 3600.0)
    fresh_score = 1.0 if age_h <= 24 else (0.65 if age_h <= 72 else (0.35 if age_h <= 168 else 0.0))
    agency = is_staffing_agency(company_name or (job.company.name if getattr(job, "company", None) else ""), job.description_raw or "")

    raw = 0.34 * vec_sim + 0.42 * kw_score + 0.19 * loc_score + 0.05 * fresh_score
    if conflict:
        raw -= 0.38
    elif not anchored and title_hits == 0 and len(matched_skills) < 2:
        raw -= 0.28
    if agency:
        raw -= 0.06
    if exp_gap > 3:
        raw -= 0.10

    # Smooth calibration to 10..98%
    pct = int(round(max(10.0, min(98.0, 22.0 + raw * 82.0))))
    if conflict or geo_status == "mismatch":
        pct = min(pct, 42)
    elif not anchored and title_hits == 0 and len(matched_skills) < 2:
        pct = min(pct, 46)

    passes_gate = (
        pct >= BEST_MATCH_MIN_PCT
        and geo_status != "mismatch"
        and not conflict
    )
    return CanonicalMatchResult(
        raw_score=round(raw, 4),
        match_pct=pct,
        matched_skills=matched_skills[:10],
        missing_skills=missing_skills[:6],
        geo_status=geo_status,
        geo_label=geo_label,
        exp_status=exp_status,
        exp_gap_years=exp_gap,
        is_agency=agency,
        passes_best_match_gate=passes_gate,
        domain_bucket=bucket,
    )


def compute_canonical_match_light(
    *,
    title: str,
    description_head: str,
    location_raw: str | None,
    location_country: str | None,
    work_mode: str | None,
    min_exp_years: int | None,
    first_seen_at: datetime,
    company_name: str,
    vec_sim: float,
    profile: CandidateProfile,
    now: datetime | None = None,
    pre_bucket: str | None = None,
    pre_role_tokens: set[str] | None = None,
    pre_skills: list[str] | None = None,
    pre_eff_locs: list[str] | None = None,
) -> CanonicalMatchResult:
    """Fast match scorer using SQL-computed pgvector cosine similarity + truncated JD text."""
    now = now or datetime.now(UTC)
    skills = pre_skills if pre_skills is not None else extract_profile_skills(profile)
    role_tokens = pre_role_tokens if pre_role_tokens is not None else _role_tokens(profile)
    bucket = pre_bucket or detect_domain_bucket(
        getattr(profile, "domain", None),
        profile.target_roles,
        skills,
        profile.headline,
    )

    title_l = (title or "").lower()
    desc_l = (description_head or "").lower()
    blob_l = f"{title_l} {desc_l}"

    matched_skills = [sk for sk in skills if _skill_in_text(sk, blob_l)]
    skill_ratio = min(1.0, len(matched_skills) / max(1, min(len(skills), 4))) if skills else 0.0
    title_hits = sum(1 for tok in role_tokens if _skill_in_text(tok, title_l)) if role_tokens else 0
    role_ratio = min(1.0, title_hits / max(1, min(len(role_tokens), 2))) if role_tokens else 0.0
    exact_role = any(
        len(str(r).strip()) >= 5 and str(r).strip().lower() in title_l
        for r in (profile.target_roles or [])
    )
    if exact_role:
        role_ratio = 1.0

    conflict = has_domain_conflict(bucket, title or "", description_head or "")
    anchored = has_domain_anchor(bucket, title or "", description_head or "")
    kw_score = 0.62 * role_ratio + 0.38 * skill_ratio

    wants_remote = not (profile.work_modes or []) or any(
        str(w).lower() == "remote" for w in (profile.work_modes or [])
    )
    eff_locs = pre_eff_locs if pre_eff_locs is not None else list(profile.target_locations or [])
    geo_status, loc_score, geo_label = locations_compatible(
        eff_locs,
        location_raw,
        location_country,
        work_mode,
        wants_remote=wants_remote,
        user_work_modes=list(profile.work_modes or []),
    )

    exp_gap = 0
    if profile.years_experience is not None and min_exp_years is not None:
        exp_gap = int(min_exp_years) - int(profile.years_experience)
    exp_status = "strong" if exp_gap <= 1 else ("stretch" if exp_gap <= 3 else "gap")

    age_h = max(0.0, (now - first_seen_at).total_seconds() / 3600.0)
    fresh_score = 1.0 if age_h <= 24 else (0.65 if age_h <= 72 else (0.35 if age_h <= 168 else 0.0))
    agency = is_staffing_agency(company_name or "", description_head or "")

    raw = 0.34 * max(0.0, min(1.0, float(vec_sim or 0.0))) + 0.42 * kw_score + 0.19 * loc_score + 0.05 * fresh_score
    if conflict:
        raw -= 0.38
    elif not anchored and title_hits == 0 and len(matched_skills) < 2:
        raw -= 0.28
    if agency:
        raw -= 0.06
    if exp_gap > 3:
        raw -= 0.10

    pct = int(round(max(10.0, min(98.0, 22.0 + raw * 82.0))))
    if conflict or geo_status == "mismatch":
        pct = min(pct, 42)
    elif not anchored and title_hits == 0 and len(matched_skills) < 2:
        pct = min(pct, 46)

    passes_gate = pct >= BEST_MATCH_MIN_PCT and geo_status != "mismatch" and not conflict
    return CanonicalMatchResult(
        raw_score=round(raw, 4),
        match_pct=pct,
        matched_skills=matched_skills[:10],
        missing_skills=[],
        geo_status=geo_status,
        geo_label=geo_label,
        exp_status=exp_status,
        exp_gap_years=exp_gap,
        is_agency=agency,
        passes_best_match_gate=passes_gate,
        domain_bucket=bucket,
    )
