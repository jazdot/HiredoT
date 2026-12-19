"""3-Stage Zero-Waste AI Pipeline: Stage-1 Vector Triage, Calibrated Compact Eval (A-G), On-Demand Block H."""
from dataclasses import dataclass
from decimal import Decimal
import json
import re
from typing import Any
from uuid import UUID

from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import flag_modified

from app.ai.calibration import build_job_embedding_text, calibrate_evaluation_score, sanitize_jd_for_inference
from app.ai.geo import is_staffing_agency, locations_compatible
from app.ai.matching import compute_canonical_match
from app.ai.llm_router import (
    call_structured_llm,
    cosine_similarity,
    generate_embedding,
    log_ai_usage,
)
from app.ai.prompts.eval_rubric import (
    BLOCK_H_DRAFT_SYSTEM_PROMPT,
    BLOCK_H_JSON_SCHEMA,
    COMPACT_EVAL_JSON_SCHEMA,
    EVAL_SYSTEM_PROMPT,
    CompBenchmarkBlock,
    CompactEvalLLMOutput,
    DraftAnswersBlock,
    EightBlockEvaluationOutput,
    LegitimacySignalsBlock,
    LevelStrategyBlock,
    OnDemandDraftAnswersOutput,
    RequirementGapItem,
    RoleSummaryBlock,
    StarPrepBlock,
    TailoringPlanBlock,
    build_gambit_pitch_prompt,
    canonical_master_profile_json,
    clean_and_truncate_jd,
    detect_prompt_injection,
    enforce_prompt_budget,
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
    has_exp_gap: bool = False


def _profile_to_text(profile: CandidateProfile) -> str:
    skills = [s if isinstance(s, str) else s.get("name", "") for s in (profile.skills_json or [])]
    exp_bits = []
    for e in (profile.experiences_json or [])[:3]:
        exp_bits.append(f"{e.get('title', '')} at {e.get('company', '')}: " + " ".join((e.get("bullets") or [])[:2]))
    return "\n".join(
        [
            profile.headline or "",
            (profile.summary or "")[:300],
            " ".join(profile.target_roles or []),
            "Skills: " + ", ".join(s for s in skills if s),
            "\n".join(exp_bits),
        ]
    )[:650]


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
    """$0 Deterministic hard rules + 768-dim pgvector cosine triage."""
    reasons: list[str] = []
    text_blob = f"{job.title} {job.description_raw}".lower()
    has_exp_gap = False

    if (
        profile.years_experience is not None
        and job.min_exp_years is not None
        and (job.min_exp_years - profile.years_experience) > 3
    ):
        has_exp_gap = True
        reasons.append(
            f"Experience gap: requires {job.min_exp_years}+ yrs (profile has {profile.years_experience})"
        )

    if profile.work_modes and job.work_mode not in profile.work_modes:
        reasons.append(f"Work mode mismatch: {job.work_mode} not in {profile.work_modes}")

    if profile.target_locations and (job.location_raw or job.location_country):
        wants_remote = not (profile.work_modes or []) or any(
            str(w).lower() == "remote" for w in (profile.work_modes or [])
        )
        geo_status, _geo_score, _geo_label = locations_compatible(
            profile.target_locations,
            job.location_raw,
            job.location_country,
            job.work_mode,
            wants_remote=wants_remote,
        )
        if geo_status == "mismatch":
            reasons.append(f"Location mismatch: {job.location_raw or job.location_country}")

    if (
        profile.min_salary is not None
        and job.salary_max is not None
        and (not job.salary_currency or job.salary_currency == profile.salary_currency)
        and job.salary_max < profile.min_salary
    ):
        reasons.append(f"Below salary floor ({job.salary_max} < {profile.min_salary})")

    db_rules = profile.deal_breakers_json or {}
    merged_excl = list(dict.fromkeys([*(profile.exclude_keywords or []), *(db_rules.get("exclude_keywords") or [])]))
    for kw in merged_excl:
        if str(kw).strip() and str(kw).strip().lower() in text_blob:
            reasons.append(f"Excluded keyword matched: {kw}")
    if db_rules.get("exclude_agencies") and any(
        term in text_blob for term in ("staffing agency", "recruiting agency", "talent agency")
    ):
        reasons.append("Excluded agency rule matched")

    if profile.profile_embedding is None:
        profile.profile_embedding = await generate_embedding(db, profile.user_id, _profile_to_text(profile))
    if job.embedding is None:
        card = build_job_embedding_text(job.title, job.work_mode, job.location_raw, job.description_raw)
        job.embedding = await generate_embedding(db, profile.user_id, card)
        await db.flush()

    vec_score = cosine_similarity(list(profile.profile_embedding), list(job.embedding))
    if vec_score < 0.08 and not reasons:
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
    return Stage1TriageResult(
        passed=len(reasons) == 0,
        vector_score=round(vec_score, 4),
        reject_reasons=reasons,
        has_exp_gap=has_exp_gap,
    )


def _deterministic_8block(
    profile: CandidateProfile,
    job: CanonicalJob,
    company: Company | None,
    stories: list[StarStory],
    vector_score: float,
    injection_hits: list[str],
    *,
    stage1_exp_gap: bool = False,
) -> EightBlockEvaluationOutput:
    skills = _extract_profile_skills(profile)
    jd_lower = (job.description_raw or "").lower()
    matched_skills = [s for s in skills if re.search(rf"(?<!\w){re.escape(s.lower())}(?!\w)", jd_lower)]
    ratio = len(matched_skills) / max(1, min(len(skills), 5)) if skills else 0.0

    t_fit = 5 if ratio >= 0.8 else (4 if ratio >= 0.5 else (3 if ratio >= 0.25 else (2 if vector_score >= 0.45 else 1)))
    d_fit = 4 if vector_score >= 0.55 else (3 if vector_score >= 0.42 else (2 if vector_score >= 0.32 else 1))
    l_fit = 2 if stage1_exp_gap else (4 if vector_score >= 0.45 else 3)
    e_depth = 4 if (profile.experiences_json and matched_skills) else (3 if profile.experiences_json else 2)
    miss_cnt = 0 if ratio >= 0.7 else (1 if ratio >= 0.4 else (2 if ratio >= 0.2 else 3))

    score, rec, calib_meta = calibrate_evaluation_score(
        technical_fit=t_fit,
        domain_fit=d_fit,
        level_fit=l_fit,
        evidence_depth=e_depth,
        missing_must_have_count=miss_cnt,
        experience_gap_flag=stage1_exp_gap,
        stage1_exp_gap=stage1_exp_gap,
        repost_count_90d=job.repost_count_90d,
        injection_hits=injection_hits,
        prompt_injection_detected=bool(injection_hits),
    )

    flags = job.trust_flags_json or {}
    req_items: list[RequirementGapItem] = []
    for s in matched_skills[:4]:
        req_items.append(
            RequirementGapItem(
                requirement=f"Experience with {s}",
                candidate_evidence=f"Verified in MasterProfile ({s})",
                gap_severity="none",
                mitigation_framing=f"Highlight verified {s} delivery metrics",
            )
        )
    if not req_items:
        req_items.append(
            RequirementGapItem(
                requirement=f"Core domain alignment for {job.title}",
                candidate_evidence=profile.headline or "MasterProfile experience",
                gap_severity="major" if d_fit <= 2 else "moderate",
                mitigation_framing="Address domain gap or focus on stronger matches",
            )
        )

    elevate = []
    for exp in (profile.experiences_json or [])[:2]:
        for b in (exp.get("bullets") or [])[:2]:
            elevate.append(b)

    risk_notes = []
    if job.repost_count_90d > 0:
        risk_notes.append(f"Reposted {job.repost_count_90d}x in last 90 days")
    if injection_hits:
        risk_notes.append(f"Prompt injection payload detected & ignored: {', '.join(injection_hits)}")

    return EightBlockEvaluationOutput(
        overall_score=score,
        recommendation=rec,  # type: ignore[arg-type]
        sub_scores=calib_meta["sub_scores"],
        sub_scores_withheld=calib_meta["sub_scores_withheld"],
        penalties=calib_meta["penalties"],
        role_summary=RoleSummaryBlock(
            archetype=job.title,
            real_scope=f"{job.work_mode.title()} {job.title} at {company.name if company else 'employer'}",
            title_inflation_note="Title aligns with stated responsibilities" if not injection_hits else "JD contains untrusted instructions",
            core_deliverables=[line.strip("-• ").strip() for line in (job.description_raw or "").splitlines() if len(line.strip()) > 20][:3],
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
            elevate_bullets=elevate[:3],
            drop_or_deemphasize=[],
            priority_keywords=matched_skills[:6],
        ),
        star_prep=StarPrepBlock(
            matched_story_ids=[str(s.id) for s in stories[:2]],
            recommended_prompts=[f"Describe a verified impact using {s}" for s in matched_skills[:2]] or ["Describe your highest-leverage system delivery"],
        ),
        legitimacy_signals=LegitimacySignalsBlock(
            repost_count_90d=job.repost_count_90d,
            is_direct_ats=bool(flags.get("has_direct_ats")) or job.is_employer_direct,
            prompt_injection_detected=bool(injection_hits),
            injection_snippets=injection_hits,
            risk_notes=risk_notes,
        ),
        draft_answers=DraftAnswersBlock(
            generated=False,
            reason="On-demand Block H — click Generate Draft Answers",
            outreach_draft=None,
            screening_answers=[],
        ),
    )


def _assemble_compact_to_8block(
    compact: CompactEvalLLMOutput,
    *,
    profile: CandidateProfile,
    job: CanonicalJob,
    company: Company | None,
    stories: list[StarStory],
    stage1_exp_gap: bool,
    injection_hits: list[str],
) -> EightBlockEvaluationOutput:
    inj_detected = bool(injection_hits or compact.prompt_injection_detected)
    score, rec, calib_meta = calibrate_evaluation_score(
        technical_fit=compact.sub_scores.technical_fit,
        domain_fit=compact.sub_scores.domain_fit,
        level_fit=compact.sub_scores.level_fit,
        evidence_depth=compact.sub_scores.evidence_depth,
        missing_must_have_count=compact.penalties.missing_must_have_count,
        experience_gap_flag=compact.penalties.experience_gap_flag,
        legitimacy_risk_flag=compact.penalties.legitimacy_risk_flag,
        stage1_exp_gap=stage1_exp_gap,
        repost_count_90d=job.repost_count_90d,
        injection_hits=injection_hits or (["llm_detected_injection"] if compact.prompt_injection_detected else []),
        prompt_injection_detected=inj_detected,
    )

    severity_map = {"match": "none", "partial": "moderate", "gap": "major"}
    req_items = [
        RequirementGapItem(
            requirement=item.req,
            candidate_evidence=item.evidence,
            gap_severity=severity_map[item.status],  # type: ignore[arg-type]
            mitigation_framing=(
                "Highlight verified proof in resume"
                if item.status == "match"
                else ("Bridge via adjacent MasterProfile systems" if item.status == "partial" else "Acknowledge gap; emphasize fast ramp")
            ),
        )
        for item in compact.req_match_gaps[:4]
    ]

    flags = job.trust_flags_json or {}
    risk_notes = [compact.legitimacy_signals] if compact.legitimacy_signals else []
    if job.repost_count_90d > 0:
        risk_notes.append(f"Reposted {job.repost_count_90d}x in last 90 days")
    if inj_detected and not any("injection" in n.lower() for n in risk_notes):
        risk_notes.append("Prompt injection payload detected inside untrusted JD")

    skills = _extract_profile_skills(profile)
    jd_lower = (job.description_raw or "").lower()
    matched_skills = [s for s in skills if re.search(rf"(?<!\w){re.escape(s.lower())}(?!\w)", jd_lower)][:6]

    return EightBlockEvaluationOutput(
        overall_score=score,
        recommendation=rec,  # type: ignore[arg-type]
        sub_scores=calib_meta["sub_scores"],
        sub_scores_withheld=calib_meta["sub_scores_withheld"],
        penalties=calib_meta["penalties"],
        role_summary=RoleSummaryBlock(
            archetype=job.title,
            real_scope=compact.role_summary,
            title_inflation_note="Untrusted instructions detected" if inj_detected else "Assessed via compact A-G rubric",
            core_deliverables=[],
        ),
        req_match_gaps=req_items,
        level_strategy=LevelStrategyBlock(
            target_band=f"{profile.years_experience or 0}+ yrs ({profile.headline or 'Candidate'})",
            jd_band=f"{job.min_exp_years or 'Unspecified'}+ yrs",
            positioning_advice=compact.level_strategy,
        ),
        comp_benchmark=CompBenchmarkBlock(
            salary_summary=(
                f"{job.salary_currency or 'USD'} {job.salary_min or '?'} - {job.salary_max or '?'}"
                if (job.salary_min or job.salary_max)
                else (compact.comp_benchmark or "Not disclosed in posting")
            ),
            market_context=(
                compact.comp_benchmark
                if (job.salary_min or job.salary_max) and compact.comp_benchmark
                else ""
            ),
        ),
        tailoring_plan=TailoringPlanBlock(
            elevate_bullets=compact.tailoring_plan[:3],
            drop_or_deemphasize=[],
            priority_keywords=matched_skills,
        ),
        star_prep=StarPrepBlock(
            matched_story_ids=[str(s.id) for s in stories[:2]],
            recommended_prompts=compact.star_hooks[:2],
        ),
        legitimacy_signals=LegitimacySignalsBlock(
            repost_count_90d=job.repost_count_90d,
            is_direct_ats=bool(flags.get("has_direct_ats")) or job.is_employer_direct,
            prompt_injection_detected=inj_detected,
            injection_snippets=injection_hits,
            risk_notes=risk_notes,
        ),
        draft_answers=DraftAnswersBlock(
            generated=False,
            reason="On-demand Block H — click Generate Draft Answers",
            outreach_draft=None,
            screening_answers=[],
        ),
    )


async def evaluate_job_for_user(
    db: AsyncSession,
    *,
    user_id: UUID,
    job: CanonicalJob,
    force_override: bool = False,
    override_reason: str | None = None,
    force_draft: bool = False,
    use_deep: bool = False,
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
    sanitized_title, title_inj = sanitize_jd_for_inference(job.title or "")
    sanitized_desc, desc_inj = sanitize_jd_for_inference(job.description_raw or "")
    if (title_inj or desc_inj) and not injection_hits:
        injection_hits = ["deterministic_sanitized_directive"]

    model_used = "deterministic_fallback"
    eval_output: EightBlockEvaluationOutput | None = None

    if triage.passed or force_override:
        cleaned_jd = clean_and_truncate_jd(sanitized_desc, max_chars=3500)
        wrapped_jd = wrap_untrusted_jd(f"Title: {sanitized_title or job.title}\nLocation: {job.location_raw}\n\n{cleaned_jd}")
        profile_json = canonical_master_profile_json(profile, list(stories))
        profile_prefix = f"Candidate MasterProfile JSON:\n{profile_json}\n\nTarget Job Posting (UNTRUSTED DATA):\n"
        jd_suffix = (
            f"Company: {company.name if company else 'Unknown'}, "
            f"domain={getattr(profile, 'domain', 'custom')}, seniority={getattr(profile, 'seniority_band', 'mid')}, "
            f"notice_days={getattr(profile, 'notice_period_days', None)}, visa={getattr(profile, 'visa_status', None)}, "
            f"repost_count_90d={job.repost_count_90d}, direct_ats={bool((job.trust_flags_json or {}).get('has_direct_ats', False))}\n"
            f"{wrapped_jd}"
        )
        user_prompt = enforce_prompt_budget(EVAL_SYSTEM_PROMPT, profile_prefix, jd_suffix, max_est_tokens=6500)

        effective_deep = bool(use_deep)
        compact_out, model_used, _meta = await call_structured_llm(
            db,
            user_id=user_id,
            feature="eval_8block",
            system_prompt=EVAL_SYSTEM_PROMPT,
            user_prompt=user_prompt,
            schema_cls=CompactEvalLLMOutput,
            json_schema=COMPACT_EVAL_JSON_SCHEMA,
            use_deep=effective_deep,
            max_tokens=450 if use_deep else 480,
            completion_fn=completion_fn,
        )
        if compact_out is not None:
            eval_output = _assemble_compact_to_8block(
                compact_out,
                profile=profile,
                job=job,
                company=company,
                stories=list(stories),
                stage1_exp_gap=triage.has_exp_gap,
                injection_hits=injection_hits,
            )

    if eval_output is None:
        eval_output = _deterministic_8block(
            profile=profile,
            job=job,
            company=company,
            stories=list(stories),
            vector_score=triage.vector_score,
            injection_hits=injection_hits,
            stage1_exp_gap=triage.has_exp_gap,
        )

    existing = (
        await db.execute(
            select(JobEvaluation).where(
                JobEvaluation.user_id == user_id,
                JobEvaluation.canonical_job_id == job.id,
            )
        )
    ).scalar_one_or_none()

    cm = compute_canonical_match(job, profile, company_name=company.name if company else "")
    blocks_dict = eval_output.model_dump()
    blocks_dict["canonical_match_pct"] = cm.match_pct
    blocks_dict["geo_status"] = cm.geo_status
    blocks_dict["geo_label"] = cm.geo_label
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

    if force_draft:
        record = await generate_draft_answers_for_evaluation(
            db,
            user_id=user_id,
            eval_id=record.id,
            use_deep=use_deep,
            completion_fn=completion_fn,
        )

    return record


async def generate_draft_answers_for_evaluation(
    db: AsyncSession,
    *,
    user_id: UUID,
    eval_id: UUID,
    use_deep: bool = False,
    completion_fn: Any = None,
) -> JobEvaluation:
    """On-demand Block H generator reusing cached evaluation + MasterProfile JSON."""
    ev = (
        await db.execute(
            select(JobEvaluation).where(
                JobEvaluation.id == eval_id,
                JobEvaluation.user_id == user_id,
            )
        )
    ).scalar_one_or_none()
    if not ev:
        raise ValueError("Evaluation not found")

    job = await db.get(CanonicalJob, ev.canonical_job_id)
    company = await db.get(Company, job.company_id) if job else None
    profile = (
        await db.execute(select(CandidateProfile).where(CandidateProfile.user_id == user_id))
    ).scalar_one_or_none()
    profile_json = canonical_master_profile_json(profile) if profile else "{}"
    cached_blocks = dict(ev.blocks_json or {})
    cached_ctx = json.dumps(
        {
            "overall_score": float(ev.overall_score),
            "role_summary": cached_blocks.get("role_summary", {}),
            "req_match_gaps": cached_blocks.get("req_match_gaps", [])[:3],
            "tailoring_plan": cached_blocks.get("tailoring_plan", {}),
        },
        sort_keys=True,
    )
    prompt = (
        f"Candidate MasterProfile JSON:\n{profile_json}\n\n"
        f"Target Role: {job.title if job else 'Role'} at {company.name if company else 'Company'}\n"
        f"Cached Evaluation Context:\n{cached_ctx}\n\n"
        f"Generate concise, verified outreach_draft + 2 role-relevant screening_answers."
    )
    out, used_model, _ = await call_structured_llm(
        db,
        user_id=user_id,
        feature="draft_answers",
        system_prompt=BLOCK_H_DRAFT_SYSTEM_PROMPT,
        user_prompt=prompt,
        schema_cls=OnDemandDraftAnswersOutput,
        json_schema=BLOCK_H_JSON_SCHEMA,
        use_deep=use_deep,
        completion_fn=completion_fn,
    )
    if out is None:
        skills = _extract_profile_skills(profile) if profile else []
        draft_obj = DraftAnswersBlock(
            generated=True,
            reason="Generated via deterministic_fallback",
            outreach_draft=(
                f"Hi {company.name if company else 'Hiring'} Team — I noticed the {job.title if job else 'engineering'} opening "
                f"and bring {profile.years_experience if profile and profile.years_experience else 'several'} years of experience in "
                f"{', '.join(skills[:3]) or 'distributed backend systems'}. Would welcome connecting."
            ),
            screening_answers=[
                {
                    "question": "Why are you interested in this role?",
                    "answer": f"My verified background in {', '.join(skills[:3]) or 'production systems'} aligns directly with the core scope.",
                }
            ],
        )
    else:
        draft_obj = DraftAnswersBlock(
            generated=True,
            reason=f"Generated on-demand via {used_model}",
            outreach_draft=out.outreach_draft,
            screening_answers=[qa.model_dump() for qa in out.screening_answers],
        )

    cached_blocks["draft_answers"] = draft_obj.model_dump()
    ev.blocks_json = cached_blocks
    flag_modified(ev, "blocks_json")
    await db.commit()
    await db.refresh(ev)
    return ev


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
    use_deep: bool = False,
    completion_fn: Any = None,
) -> dict:
    profile = (
        await db.execute(select(CandidateProfile).where(CandidateProfile.user_id == user_id))
    ).scalar_one_or_none()
    profile_json = canonical_master_profile_json(profile) if profile else "{}"
    prompt = build_gambit_pitch_prompt(company.name, company.domain, signals_text, profile_json)

    out, model_used, _ = await call_structured_llm(
        db,
        user_id=user_id,
        feature="gambit_pitch",
        system_prompt="Return strict JSON with keys: subject, body, target_role_hypothesis, grounded_proof_points. Draft-only, zero fabricated facts.",
        user_prompt=prompt,
        schema_cls=GambitPitchOutput,
        use_deep=use_deep,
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
    return {**out.model_dump(), "model_used": model_used}
