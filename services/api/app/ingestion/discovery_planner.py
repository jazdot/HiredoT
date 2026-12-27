"""Phase 17 LLM Resume-Contextualized Discovery Planner (cached on candidate_profiles.discovery_plan_json)."""
from __future__ import annotations

from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.geo import parse_location_tokens
from app.ai.llm_router import call_structured_llm
from app.ingestion.role_taxonomy import detect_domain_bucket, expand_role_queries
from app.models.profile import CandidateProfile


class DiscoveryPlanSchema(BaseModel):
    search_queries: list[str] = Field(default_factory=list, max_length=5)
    must_match_domains: list[str] = Field(default_factory=list, max_length=8)
    exclude_domains: list[str] = Field(default_factory=list, max_length=8)
    inferred_home_country: str = Field(default="", max_length=64)
    inferred_home_city: str = Field(default="", max_length=64)


DISCOVERY_PLAN_JSON_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "search_queries": {"type": "array", "maxItems": 5, "items": {"type": "string", "maxLength": 70}},
        "must_match_domains": {"type": "array", "maxItems": 8, "items": {"type": "string", "maxLength": 40}},
        "exclude_domains": {"type": "array", "maxItems": 8, "items": {"type": "string", "maxLength": 40}},
        "inferred_home_country": {"type": "string", "maxLength": 64},
        "inferred_home_city": {"type": "string", "maxLength": 64},
    },
    "required": [
        "search_queries",
        "must_match_domains",
        "exclude_domains",
        "inferred_home_country",
        "inferred_home_city",
    ],
    "additionalProperties": False,
}

_PLAN_SYSTEM_PROMPT = (
    "You are HiredoT Search Planner. Read the candidate resume and profile to design targeted job board searches.\n"
    "Output strict JSON with:\n"
    "- search_queries: 4-5 realistic job-board queries matching their exact niche and seniority (include city when relevant).\n"
    "- must_match_domains: core domain keywords (lowercase).\n"
    "- exclude_domains: unrelated roles/industries to exclude.\n"
    "- inferred_home_country & inferred_home_city: candidate's real city and country (empty string if unknown).\n"
    "NEVER invent skills not present in the resume."
)


def _deterministic_plan(profile: CandidateProfile) -> dict[str, Any]:
    bucket = detect_domain_bucket(
        getattr(profile, "domain", None),
        profile.target_roles,
        profile.skills_json,
        profile.headline,
    )
    cluster_slug, queries = expand_role_queries(
        domain=getattr(profile, "domain", None),
        target_roles=profile.target_roles,
        skills=profile.skills_json,
        headline=profile.headline,
        max_queries=5,
    )
    loc_blob = " ".join(
        [
            *(profile.target_locations or []),
            str((profile.contact_links_json or {}).get("city") or ""),
            str((profile.contact_json or {}).get("location") or ""),
        ]
    )
    tokens = parse_location_tokens(loc_blob)
    inferred_country = sorted(tokens.countries)[0].title() if tokens.countries else ""
    inferred_city = sorted(tokens.cities)[0].title() if tokens.cities else ""

    skills = [
        str(s if isinstance(s, str) else s.get("name", "")).strip().lower()
        for s in (profile.skills_json or [])
        if str(s if isinstance(s, str) else s.get("name", "")).strip()
    ]
    return {
        "search_queries": queries,
        "must_match_domains": list(dict.fromkeys([bucket, *skills[:6]])),
        "exclude_domains": ["healthcare_billing", "facilities", "civil_engineer"],
        "inferred_home_country": inferred_country,
        "inferred_home_city": inferred_city,
        "cluster_slug": cluster_slug,
        "bucket": bucket,
        "source": "deterministic",
        "generated_at": datetime.now(UTC).isoformat(),
    }


async def build_resume_discovery_plan(
    db: AsyncSession,
    *,
    user_id: UUID,
    profile: CandidateProfile,
    force: bool = False,
    allow_llm: bool = True,
) -> dict[str, Any]:
    """Return cached LLM discovery plan from candidate_profiles.discovery_plan_json, or compute and persist it."""
    existing = getattr(profile, "discovery_plan_json", None)
    if isinstance(existing, dict) and not force and existing.get("search_queries"):
        return existing

    det = _deterministic_plan(profile)
    if not allow_llm:
        profile.discovery_plan_json = det
        await db.commit()
        return det

    resume_text = str(getattr(profile, "uploaded_resume_text", None) or "").strip()
    skills_str = ", ".join(
        str(s if isinstance(s, str) else s.get("name", "")).strip()
        for s in (profile.skills_json or [])[:18]
    )
    exp_lines = []
    for e in (profile.experiences_json or [])[:4]:
        if isinstance(e, dict):
            exp_lines.append(f"- {e.get('title', '')} at {e.get('company', '')} ({e.get('location', '')})")
    proj_lines = []
    for p in (profile.projects_json or [])[:3]:
        if isinstance(p, dict):
            proj_lines.append(f"- {p.get('name', '')}: {str(p.get('description', ''))[:100]}")

    context_parts = [
        f"Headline: {profile.headline}",
        f"Summary: {(profile.summary or '')[:400]}",
        f"Target Roles: {', '.join(profile.target_roles or [])}",
        f"Target Locations: {', '.join(profile.target_locations or [])}",
        f"Contact City: {(profile.contact_links_json or {}).get('city', '')}",
        f"Skills: {skills_str}",
    ]
    if exp_lines:
        context_parts.append("Experiences:\n" + "\n".join(exp_lines))
    if proj_lines:
        context_parts.append("Projects:\n" + "\n".join(proj_lines))
    if resume_text:
        context_parts.append(f"Uploaded Resume Excerpt:\n{resume_text[:2800]}")

    user_prompt = "\n".join(context_parts)
    llm_plan, model_used, _ = await call_structured_llm(
        db,
        user_id=user_id,
        feature="discovery_plan",
        system_prompt=_PLAN_SYSTEM_PROMPT,
        user_prompt=user_prompt,
        schema_cls=DiscoveryPlanSchema,
        json_schema=DISCOVERY_PLAN_JSON_SCHEMA,
        use_deep=False,
        max_tokens=220,
        allow_onboarding_parse_override=True,
    )
    if llm_plan and llm_plan.search_queries:
        plan = {
            "search_queries": [q.strip() for q in llm_plan.search_queries if q.strip()][:5],
            "must_match_domains": [d.strip().lower() for d in llm_plan.must_match_domains if d.strip()],
            "exclude_domains": [d.strip().lower() for d in llm_plan.exclude_domains if d.strip()],
            "inferred_home_country": llm_plan.inferred_home_country.strip() or det["inferred_home_country"],
            "inferred_home_city": llm_plan.inferred_home_city.strip() or det["inferred_home_city"],
            "cluster_slug": det["cluster_slug"],
            "bucket": det["bucket"],
            "source": model_used,
            "generated_at": datetime.now(UTC).isoformat(),
        }
    else:
        plan = det

    profile.discovery_plan_json = plan
    await db.commit()
    return plan
