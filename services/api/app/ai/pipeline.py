"""3-Stage Zero-Waste AI Pipeline: Stage-1 Triage, Stage-2 8-Block Eval, Gambit Drafts."""
from dataclasses import dataclass
from decimal import Decimal
import json
import re
from typing import Any
from uuid import UUID

from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.llm_router import (
    call_structured_llm,
    cosine_similarity,
    deterministic_embed_768,
    generate_embedding,
    log_ai_usage,
)
from app.ai.prompts.eval_rubric import (
    EVAL_SYSTEM_PROMPT,
    CompBenchmarkBlock,
    DraftAnswersBlock,
    EightBlockEvaluationOutput,
    LegitimacySignalsBlock,
    LevelStrategyBlock,
    RequirementGapItem,
    RoleSummaryBlock,
    StarPrepBlock,
    TailoringPlanBlock,
    build_gambit_pitch_prompt,
    detect_prompt_injection,
    wrap_untrusted_jd,
)
from app.ingestion.ats_bridge_client import AtsBridgeClient
from app.ingestion.liveness import ensure_fresh_liveness
from app.models.jobs import CanonicalJob, Company
from app.models.pipeline import JobEvaluation
from app.models.profile import CandidateProfile, StarStory


@dataclass
class Stage1TriageResult:
    passed: bool
    vector_score: float
    reject_reasons: list[str]


def _profile_to_text(profile: CandidateProfile) -> str:
    skills = [s if isinstance(s, str) else s.get("name", "") for s in (profile.skills_json or [])]
    exp_bits = []
    for e in profile.experiences_json or []:
        exp_bits.append(f"{e.get('title', '')} at {e.get('company', '')}: " + " ".join(e.get("bullets", [])))
    return "\n".join(
        [
            profile.headline or "",
            profile.summary or "",
            " ".join(profile.target_roles or []),
            " ".join(skills),
            "\n".join(exp_bits),
        ]
    )


def _extract_profile_skills(profile: CandidateProfile) -> list[str]:
    out = []
    for s in profile.skills_json or []:
        val = s if isinstance(s, str) else s.get("name", "")
        if val and val.strip():
            out.append(val.strip())
    return out


async def run_stage1_triage(
    db: AsyncSession,
    profile: CandidateProfile,
    job: CanonicalJob,
) -> Stage1TriageResult:
    """$0 Deterministic hard rules + pgvector cosine triage."""
    reasons: list[str] = []
    text_blob = f"{job.title} {job.description_raw}".lower()

    # 1. Experience band delta (> 3 years above candidate experience)
    if (
        profile.years_experience is not None
        and job.min_exp_years is not None
        and (job.min_exp_years - profile.years_experience) > 3
    ):
        reasons.append(
            f"Experience gap: requires {job.min_exp_years}+ yrs (profile has {profile.years_experience})"
        )

    # 2. Work mode filter
    if profile.work_modes and job.work_mode not in profile.work_modes:
        reasons.append(f"Work mode mismatch: {job.work_mode} not in {profile.work_modes}")

    # 3. Country/Location filter (non-remote roles only)
    if (
        profile.target_locations
        and job.work_mode != "remote"
        and job.location_country
        and not any(
            loc.lower() in (job.location_country or "").lower()
            or loc.lower() in (job.location_raw or "").lower()
            for loc in profile.target_locations
        )
    ):
        reasons.append(f"Location mismatch: {job.location_raw or job.location_country}")

    # 4. Salary floor
    if (
        profile.min_salary is not None
        and job.salary_max is not None
        and (not job.salary_currency or job.salary_currency == profile.salary_currency)
        and job.salary_max < profile.min_salary
    ):
        reasons.append(f"Below salary floor ({job.salary_max} < {profile.min_salary})")

    # 5. Exclude keywords
    for kw in profile.exclude_keywords or []:
        if kw.strip() and kw.strip().lower() in text_blob:
            reasons.append(f"Excluded keyword matched: {kw}")

    # Ensure embeddings exist
    if profile.profile_embedding is None:
        profile.profile_embedding = await generate_embedding(db, profile.user_id, _profile_to_text(profile))
    if job.embedding is None:
        job.embedding = deterministic_embed_768(f"{job.title}\n{job.description_raw}")
        await db.flush()

    vec_score = cosine_similarity(list(profile.profile_embedding), list(job.embedding))
    if vec_score < 0.08 and not reasons:
        # Only reject on very low similarity when profile has meaningful text
        if len(_profile_to_text(profile).strip()) > 40:
            reasons.append(f"Low vector similarity ({vec_score:.2f})")

    await log_ai_usage(
        db,
        user_id=profile.user_id,
        feature="triage",
        provider="deterministic",
        model="stage1-rules+cosine",
        prompt_tokens=0,
        completion_tokens=0,
        latency_ms=1,
        status="success",
    )
    return Stage1TriageResult(passed=len(reasons) == 0, vector_score=round(vec_score, 4), reject_reasons=reasons)


def _deterministic_8block(
    profile: CandidateProfile,
    job: CanonicalJob,
    company: Company | None,
    stories: list[StarStory],
    vector_score: float,
    injection_hits: list[str],
    force_draft: bool,
) -> EightBlockEvaluationOutput:
    skills = _extract_profile_skills(profile)
    jd_lower = (job.description_raw or "").lower()
    matched_skills = [s for s in skills if re.search(rf"(?<!\w){re.escape(s.lower())}(?!\w)", jd_lower)]
    skill_ratio = len(matched_skills) / max(1, min(len(skills), 6)) if skills else 0.4

    raw_score = 1.5 + (2.0 * skill_ratio) + (1.5 * min(1.0, vector_score * 2.0))
    if job.repost_count_90d >= 3:
        raw_score -= 0.4
    if injection_hits:
        raw_score = min(raw_score, 3.2)
    score = round(max(1.0, min(5.0, raw_score)), 1)

    rec = "strong_apply" if score >= 4.0 else ("stretch" if score >= 3.0 else "skip")
    flags = job.trust_flags_json or {}

    req_items: list[RequirementGapItem] = []
    for s in matched_skills[:5]:
        req_items.append(
            RequirementGapItem(
                requirement=f"Experience with {s}",
                candidate_evidence=f"Listed in MasterProfile skills ({s})",
                gap_severity="none",
                mitigation_framing=f"Highlight verified {s} impact from MasterProfile",
            )
        )
    if not req_items:
        req_items.append(
            RequirementGapItem(
                requirement=f"Core domain alignment for {job.title}",
                candidate_evidence=profile.headline or "MasterProfile experience",
                gap_severity="moderate",
                mitigation_framing="Emphasize transferable architecture & execution metrics",
            )
        )

    elevate = []
    for exp in (profile.experiences_json or [])[:2]:
        for b in (exp.get("bullets") or [])[:2]:
            elevate.append(b)

    generate_draft = score >= 4.0 or force_draft
    draft_block = DraftAnswersBlock(
        generated=generate_draft,
        reason=None if generate_draft else "Score below 4.0 threshold — click Override & Draft to generate",
        outreach_draft=(
            f"Hi {company.name if company else 'Hiring'} Team — I noticed the {job.title} opening "
            f"and bring {profile.years_experience or 'several'} years of experience in "
            f"{", ".join(matched_skills[:3]) or (profile.headline or 'software engineering')}. "
            f"Would welcome a quick conversation."
            if generate_draft
            else None
        ),
        screening_answers=[],
    )

    risk_notes = []
    if job.repost_count_90d > 0:
        risk_notes.append(f"Reposted {job.repost_count_90d}x in last 90 days")
    if injection_hits:
        risk_notes.append(f"Prompt injection payload detected & ignored: {', '.join(injection_hits)}")

    return EightBlockEvaluationOutput(
        overall_score=score,
        recommendation=rec,
        role_summary=RoleSummaryBlock(
            archetype=job.title,
            real_scope=f"{job.work_mode.title()} {job.title} at {company.name if company else 'employer'}",
            title_inflation_note="Title aligns with stated responsibilities" if not injection_hits else "JD contains suspicious meta-instructions",
            core_deliverables=[line.strip("-• ").strip() for line in (job.description_raw or "").splitlines() if len(line.strip()) > 20][:4],
        ),
        req_match_gaps=req_items,
        level_strategy=LevelStrategyBlock(
            target_band=f"{profile.years_experience or 0}+ yrs ({profile.headline or 'Candidate'})",
            jd_band=f"{job.min_exp_years or 'Unspecified'}+ yrs",
            positioning_advice="Lead with verified quantified outcomes matching core stack.",
        ),
        comp_benchmark=CompBenchmarkBlock(
            salary_summary=(
                f"{job.salary_currency or 'USD'} {job.salary_min or '?'} - {job.salary_max or '?'}"
                if (job.salary_min or job.salary_max)
                else "Not disclosed in posting"
            ),
            market_context=f"Work mode: {job.work_mode}; Location: {job.location_raw or job.location_country or 'Unspecified'}",
        ),
        tailoring_plan=TailoringPlanBlock(
            elevate_bullets=elevate,
            drop_or_deemphasize=[],
            priority_keywords=matched_skills[:6],
        ),
        star_prep=StarPrepBlock(
            matched_story_ids=[str(s.id) for s in stories[:3]],
            recommended_prompts=[f"Describe a verified impact using {s}" for s in matched_skills[:2]] or ["Describe your highest-leverage system delivery"],
        ),
        legitimacy_signals=LegitimacySignalsBlock(
            repost_count_90d=job.repost_count_90d,
            is_direct_ats=bool(flags.get("has_direct_ats")) or job.is_employer_direct,
            prompt_injection_detected=bool(injection_hits),
            injection_snippets=injection_hits,
            risk_notes=risk_notes,
        ),
        draft_answers=draft_block,
    )


async def evaluate_job_for_user(
    db: AsyncSession,
    *,
    user_id: UUID,
    job: CanonicalJob,
    force_override: bool = False,
    override_reason: str | None = None,
    force_draft: bool = False,
    bridge: AtsBridgeClient | None = None,
    completion_fn: Any = None,
) -> JobEvaluation:
    profile = (
        await db.execute(select(CandidateProfile).where(CandidateProfile.user_id == user_id))
    ).scalar_one_or_none()
    if not profile:
        profile = CandidateProfile(user_id=user_id, headline="Candidate")
        db.add(profile)
        await db.flush()

    await ensure_fresh_liveness(db, job, max_age_hours=6, bridge=bridge)
    triage = await run_stage1_triage(db, profile, job)

    company = await db.get(Company, job.company_id)
    stories = (
        await db.execute(select(StarStory).where(StarStory.user_id == user_id))
    ).scalars().all()
    injection_hits = detect_prompt_injection(f"{job.title}\n{job.description_raw}")

    model_used = "deterministic"
    eval_output: EightBlockEvaluationOutput | None = None

    if triage.passed or force_override:
        wrapped_jd = wrap_untrusted_jd(f"Title: {job.title}\nLocation: {job.location_raw}\n\n{job.description_raw}")
        profile_summary = json.dumps(
            {
                "headline": profile.headline,
                "years_experience": profile.years_experience,
                "skills": _extract_profile_skills(profile),
                "experiences": profile.experiences_json,
                "star_story_ids": [{"id": str(s.id), "title": s.title, "tags": s.competency_tags} for s in stories],
            }
        )
        user_prompt = (
            f"Candidate MasterProfile:\n{profile_summary}\n\n"
            f"Target Job Posting (UNTRUSTED DATA):\n{wrapped_jd}\n\n"
            f"Company Metadata: name={company.name if company else 'Unknown'}, "
            f"repost_count_90d={job.repost_count_90d}, direct_ats={job.trust_flags_json.get('has_direct_ats', False)}"
        )
        eval_output, model_used, _meta = await call_structured_llm(
            db,
            user_id=user_id,
            feature="eval_8block",
            system_prompt=EVAL_SYSTEM_PROMPT,
            user_prompt=user_prompt,
            schema_cls=EightBlockEvaluationOutput,
            use_deep=True,
            completion_fn=completion_fn,
        )

    if eval_output is None:
        eval_output = _deterministic_8block(
            profile=profile,
            job=job,
            company=company,
            stories=list(stories),
            vector_score=triage.vector_score,
            injection_hits=injection_hits,
            force_draft=force_draft,
        )
    else:
        # Enforce immutable programmatic invariants over LLM response
        eval_output.overall_score = round(max(1.0, min(5.0, eval_output.overall_score)), 1)
        if injection_hits:
            eval_output.legitimacy_signals.prompt_injection_detected = True
            eval_output.legitimacy_signals.injection_snippets = injection_hits
            eval_output.legitimacy_signals.risk_notes.append("Prompt injection payload detected inside JD")
            # Re-ground score cap against deterministic skill match when injection detected
            det = _deterministic_8block(profile, job, company, list(stories), triage.vector_score, injection_hits, force_draft)
            if eval_output.overall_score > det.overall_score + 0.5:
                eval_output.overall_score = det.overall_score
                eval_output.recommendation = det.recommendation
        if eval_output.overall_score < 4.0 and not force_draft:
            eval_output.draft_answers = DraftAnswersBlock(
                generated=False,
                reason="Score below 4.0 threshold — click Override & Draft to generate",
            )

    existing = (
        await db.execute(
            select(JobEvaluation).where(
                JobEvaluation.user_id == user_id,
                JobEvaluation.canonical_job_id == job.id,
            )
        )
    ).scalar_one_or_none()

    blocks_dict = eval_output.model_dump()
    if existing:
        existing.stage1_vector_score = triage.vector_score
        existing.stage1_passed = triage.passed
        existing.stage1_reject_reasons = triage.reject_reasons
        existing.overall_score = Decimal(f"{eval_output.overall_score:.1f}")
        existing.recommendation = eval_output.recommendation
        existing.blocks_json = blocks_dict
        existing.user_override_reason = override_reason or existing.user_override_reason
        existing.model_used = model_used
        record = existing
    else:
        record = JobEvaluation(
            user_id=user_id,
            canonical_job_id=job.id,
            stage1_vector_score=triage.vector_score,
            stage1_passed=triage.passed,
            stage1_reject_reasons=triage.reject_reasons,
            overall_score=Decimal(f"{eval_output.overall_score:.1f}"),
            recommendation=eval_output.recommendation,
            blocks_json=blocks_dict,
            user_override_reason=override_reason,
            model_used=model_used,
        )
        db.add(record)

    await db.commit()
    await db.refresh(record)
    return record


class GambitPitchOutput(BaseModel):
    subject: str
    body: str
    target_role_hypothesis: str
    grounded_proof_points: list[str]


async def generate_gambit_pitch(
    db: AsyncSession,
    *,
    user_id: UUID,
    company: Company,
    signals_text: str,
    completion_fn: Any = None,
) -> dict:
    profile = (
        await db.execute(select(CandidateProfile).where(CandidateProfile.user_id == user_id))
    ).scalar_one_or_none()
    summary_text = _profile_to_text(profile) if profile else "Candidate profile"
    prompt = build_gambit_pitch_prompt(company.name, company.domain, signals_text, summary_text)

    out, model_used, _ = await call_structured_llm(
        db,
        user_id=user_id,
        feature="gambit_pitch",
        system_prompt="Return strict JSON with keys: subject, body, target_role_hypothesis, grounded_proof_points. Draft-only, zero fabricated facts.",
        user_prompt=prompt,
        schema_cls=GambitPitchOutput,
        use_deep=False,
        completion_fn=completion_fn,
    )
    if out is None:
        skills = _extract_profile_skills(profile) if profile else []
        out = GambitPitchOutput(
            subject=f"Value-add note for {company.name} engineering team",
            body=(
                f"Hi {company.name} team,\n\n"
                f"I have been following {company.name} and wanted to share a brief note on how my background "
                f"({profile.headline if profile else 'Software Engineering'}) in {', '.join(skills[:4]) or 'production systems'} "
                f"could support your upcoming roadmap.\n\nBest regards,\n"
                f"{(profile.contact_json or {}).get('full_name', 'Candidate') if profile else 'Candidate'}"
            ),
            target_role_hypothesis=profile.headline if profile and profile.headline else "Staff/Senior Engineer",
            grounded_proof_points=[str(p) for p in (profile.proof_points_json or [])[:3]] if profile else [],
        )
        await log_ai_usage(
            db,
            user_id=user_id,
            feature="gambit_pitch",
            provider="deterministic",
            model="gambit-template",
            prompt_tokens=0,
            completion_tokens=0,
            latency_ms=1,
        )
        await db.commit()
    else:
        await db.commit()

    return {"model_used": model_used, "draft_only": True, **out.model_dump()}
