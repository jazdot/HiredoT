"""Stage-3 Fact-Locked Resume Tailor, ats-bridge /verify-cv hard gate, Typst PDF compiler, and pypdf verifier."""
from __future__ import annotations
from pathlib import Path
import re
import subprocess
from typing import Any
from uuid import UUID

from pydantic import BaseModel, Field
from pypdf import PdfReader
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.llm_router import call_structured_llm, log_ai_usage
from app.ai.prompts.eval_rubric import (
    CV_TAILOR_LOCKED_JSON_SCHEMA,
    CV_TAILOR_LOCKED_SYSTEM_PROMPT,
    TailoredLockedLLMOutput,
    canonical_master_profile_json,
    clean_and_truncate_jd,
    enforce_prompt_budget,
    wrap_untrusted_jd,
)


class SparseProfileError(ValueError):
    """Raised when a candidate tries to tailor a resume with zero experiences and zero projects."""


_META_PLACEHOLDER_RE = re.compile(
    r"\s*\(?\s*not\s+specified\s+in\s+master\s*profile\s*\)?\s*",
    re.IGNORECASE,
)


def _strip_meta_placeholders(text: str) -> str:
    return re.sub(r"\s{2,}", " ", _META_PLACEHOLDER_RE.sub(" ", str(text or ""))).strip()


def _normalize_offending_claims(raw_claims: Any, identity_violations: list[str]) -> list[dict[str, Any]]:
    def _val_str(v: Any) -> str:
        if v is None:
            return ""
        if isinstance(v, str):
            return v.strip()
        if isinstance(v, list):
            return ", ".join(s for s in (_val_str(x) for x in v) if s)
        if isinstance(v, dict):
            return _val_str(v.get("value") or v.get("claim") or v.get("snippet") or "")
        return str(v).strip()

    out: list[dict[str, Any]] = []
    seen: set[tuple[str, str]] = set()
    for item in (raw_claims or []):
        if isinstance(item, dict):
            kind = str(item.get("kind") or "unverified_claim").strip()
            val = _val_str(item.get("value") or item.get("claim") or item.get("snippet"))
        else:
            kind = "unverified_claim"
            val = _val_str(item)
        if not val or val in ("[]", "{}"):
            continue
        key = (kind, val)
        if key not in seen:
            seen.add(key)
            out.append({"kind": kind, "value": val})
    for iv in identity_violations:
        parts = iv.split(":", 1)
        kind = parts[0]
        val = parts[1].strip() if len(parts) > 1 else iv.strip()
        if val and (kind, val) not in seen:
            seen.add((kind, val))
            out.append({"kind": kind, "value": val})
    return out


def _profile_raw_skills(profile: CandidateProfile) -> list[str]:
    out: list[str] = []
    seen: set[str] = set()
    for s in (profile.skills_json or []):
        name = s if isinstance(s, str) else s.get("name", "")
        clean = str(name).strip()
        if clean and clean.lower() not in seen:
            seen.add(clean.lower())
            out.append(clean)
    return out


def _format_exp_dates(e: dict[str, Any]) -> str:
    start_d = str(e.get("start_date") or "").strip()
    end_d = str(e.get("end_date") or "Present").strip()
    return str(e.get("dates") or (f"{start_d} - {end_d}" if start_d else "Dates")).strip()


def _assemble_locked_tailored(
    locked: TailoredLockedLLMOutput,
    profile: CandidateProfile,
    job: CanonicalJob | None,
) -> tuple[TailoredResumeContent, dict[str, Any]]:
    raw_skills = _profile_raw_skills(profile)
    skill_map = {s.lower(): s for s in raw_skills}
    jd_lower = (job.description_raw if job else "").lower()

    prioritized: list[str] = []
    seen_sk: set[str] = set()
    for cand in locked.prioritized_skills:
        ck = cand.strip().lower()
        if ck in skill_map and ck not in seen_sk:
            prioritized.append(skill_map[ck])
            seen_sk.add(ck)
    # Keep remaining profile skills so nothing is dropped
    for s in raw_skills:
        if s.lower() not in seen_sk:
            prioritized.append(s)
            seen_sk.add(s.lower())

    summary_before = _strip_meta_placeholders(profile.summary or "")
    summary_after = _strip_meta_placeholders(locked.tailored_summary) or summary_before

    update_by_idx = {u.exp_idx: u.bullets for u in locked.experience_updates}
    exps: list[TailoredExpItem] = []
    bullets_changed = 0
    bullet_diffs: list[dict[str, str]] = []
    for idx, e in enumerate(profile.experiences_json or []):
        if not isinstance(e, dict):
            continue
        orig_bullets = [_strip_meta_placeholders(b) for b in (e.get("bullets") or []) if _strip_meta_placeholders(b)]
        cand_bullets = [_strip_meta_placeholders(b) for b in update_by_idx.get(idx, []) if _strip_meta_placeholders(b)]
        chosen = cand_bullets if cand_bullets else orig_bullets
        if chosen != orig_bullets:
            bullets_changed += max(1, sum(1 for a, b in zip(orig_bullets, chosen) if a != b))
            if orig_bullets and chosen:
                bullet_diffs.append(
                    {
                        "company": str(e.get("company") or ""),
                        "role": str(e.get("title") or e.get("role") or ""),
                        "before": orig_bullets[0],
                        "after": chosen[0],
                    }
                )
        exps.append(
            TailoredExpItem(
                company=str(e.get("company") or "Company").strip(),
                location=str(e.get("location") or "").strip(),
                role=str(e.get("title") or e.get("role") or "Role").strip(),
                dates=_format_exp_dates(e),
                bullets=chosen,
            )
        )

    projs = [
        TailoredProjectItem(
            name=str(p.get("name") or "Project").strip(),
            description=_strip_meta_placeholders(p.get("description") or ""),
            bullets=[_strip_meta_placeholders(b) for b in (p.get("bullets") or []) if _strip_meta_placeholders(b)],
        )
        for p in (profile.projects_json or [])
        if isinstance(p, dict)
    ]

    skills_promoted = [s for s in prioritized[:8] if s.lower() in jd_lower] if jd_lower else prioritized[:6]
    change_log = [_strip_meta_placeholders(c) for c in locked.change_log if _strip_meta_placeholders(c)]
    if not change_log and skills_promoted:
        change_log.append(f"Promoted {len(skills_promoted)} role-matched skills to the top: {', '.join(skills_promoted[:4])}")
    if bullets_changed:
        change_log.append(f"Reordered and sharpened {bullets_changed} experience bullet(s) for relevance")
    if summary_after != summary_before and summary_after:
        change_log.append("Refined summary framing to highlight verified role-relevant strengths")

    diff_summary = {
        "summary_before": summary_before,
        "summary_after": summary_after,
        "skills_before": raw_skills[:10],
        "skills_promoted": skills_promoted,
        "bullets_changed": bullets_changed,
        "bullet_diffs": bullet_diffs[:3],
        "change_log": change_log[:5],
    }
    content = TailoredResumeContent(
        headline=_strip_meta_placeholders(profile.headline or (job.title if job else "Candidate")),
        summary=summary_after,
        skills=prioritized,
        experience=exps,
        projects=projs,
    )
    return content, diff_summary


def build_deterministic_diff_summary(
    profile: CandidateProfile,
    job: CanonicalJob | None,
    tailored: TailoredResumeContent,
) -> dict[str, Any]:
    raw_skills = _profile_raw_skills(profile)
    jd_lower = (job.description_raw if job else "").lower()
    skills_promoted = [s for s in tailored.skills[:10] if s.lower() in jd_lower][:8] if jd_lower else tailored.skills[:6]
    orig_exps = [e for e in (profile.experiences_json or []) if isinstance(e, dict)]
    bullets_changed = 0
    bullet_diffs: list[dict[str, str]] = []
    for orig, new_e in zip(orig_exps, tailored.experience):
        ob = [str(b).strip() for b in (orig.get("bullets") or []) if str(b).strip()]
        nb = [str(b).strip() for b in (new_e.bullets or []) if str(b).strip()]
        if ob != nb:
            bullets_changed += max(1, sum(1 for a, b in zip(ob, nb) if a != b))
            if ob and nb:
                bullet_diffs.append({"company": new_e.company, "role": new_e.role, "before": ob[0], "after": nb[0]})
    summary_before = _strip_meta_placeholders(profile.summary or "")
    summary_after = _strip_meta_placeholders(tailored.summary or "")
    change_log: list[str] = []
    if skills_promoted:
        change_log.append(f"Moved {len(skills_promoted)} matched skill(s) to the top: {', '.join(skills_promoted[:4])}")
    if raw_skills and tailored.skills[:len(raw_skills)] != raw_skills:
        change_log.append("Reordered skills section to mirror target role keywords")
    if bullets_changed:
        change_log.append(f"Reprioritized {bullets_changed} experience bullet(s) leading with role-relevant terms")
    if summary_after != summary_before and summary_after:
        change_log.append("Led summary with your strongest matched skills for this posting")
    if not change_log:
        change_log.append("Verified existing MasterProfile content directly against ATS readability rules")
    return {
        "summary_before": summary_before,
        "summary_after": summary_after,
        "skills_before": raw_skills[:10],
        "skills_promoted": skills_promoted,
        "bullets_changed": bullets_changed,
        "bullet_diffs": bullet_diffs[:3],
        "change_log": change_log[:5],
    }
from app.core.config import get_settings
from app.ingestion.ats_bridge_client import AtsBridgeClient
from app.models.jobs import CanonicalJob
from app.models.pipeline import TailoredResume
from app.models.profile import CandidateProfile

_TYPST_ESCAPE_RE = re.compile(r"([#$@<>*_`\[\]\\])")


def escape_typst(text: str) -> str:
    return _TYPST_ESCAPE_RE.sub(r"\\\1", str(text or ""))


class TailoredExpItem(BaseModel):
    company: str
    location: str = ""
    role: str
    dates: str
    bullets: list[str] = Field(default_factory=list)


class TailoredProjectItem(BaseModel):
    name: str
    description: str = ""
    bullets: list[str] = Field(default_factory=list)


class TailoredResumeContent(BaseModel):
    headline: str
    summary: str
    skills: list[str] = Field(default_factory=list)
    experience: list[TailoredExpItem] = Field(default_factory=list)
    projects: list[TailoredProjectItem] = Field(default_factory=list)



_SENIORITY_INFLATION_RE = re.compile(
    r"\b(vp|vice president|svp|evp|chief|cto|ceo|coo|cfo|director|head of)\b",
    re.IGNORECASE,
)


def _norm_identity(value: str | None) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9+#.\s]", " ", str(value or "").lower())).strip()


def verify_experience_identity_grounding(
    selected_content: dict[str, Any], master_dict: dict[str, Any]
) -> list[str]:
    """Deterministically block fabricated companies, role titles, mismatched pairs, projects, or executive headline inflation."""
    violations: list[str] = []
    master_exps = master_dict.get("experiences_json") or []
    allowed_companies: set[str] = set()
    allowed_roles: set[str] = set()
    allowed_pairs: set[tuple[str, str]] = set()
    for e in master_exps:
        if not isinstance(e, dict):
            continue
        c = _norm_identity(e.get("company"))
        r = _norm_identity(e.get("title") or e.get("role"))
        if c:
            allowed_companies.add(c)
        if r:
            allowed_roles.add(r)
        if c and r:
            allowed_pairs.add((c, r))

    for exp in selected_content.get("experience") or []:
        if not isinstance(exp, dict):
            continue
        raw_c = str(exp.get("company") or "").strip()
        raw_r = str(exp.get("role") or exp.get("title") or "").strip()
        nc = _norm_identity(raw_c)
        nr = _norm_identity(raw_r)
        if nc and nc not in allowed_companies:
            violations.append(f"ungrounded_company:{raw_c}")
        if nr and nr not in allowed_roles:
            violations.append(f"ungrounded_title:{raw_r}")
        if nc in allowed_companies and nr in allowed_roles and (nc, nr) not in allowed_pairs:
            violations.append(f"mismatched_company_title:{raw_r}@{raw_c}")

    master_projs = master_dict.get("projects_json") or []
    allowed_projs = {
        _norm_identity(p.get("name") or p.get("title"))
        for p in master_projs
        if isinstance(p, dict) and (p.get("name") or p.get("title"))
    }
    for proj in selected_content.get("projects") or []:
        if not isinstance(proj, dict):
            continue
        raw_p = str(proj.get("name") or "").strip()
        np = _norm_identity(raw_p)
        if np and np not in allowed_projs:
            violations.append(f"ungrounded_project:{raw_p}")

    baseline_text = " ".join(
        [
            str(master_dict.get("headline") or ""),
            str(master_dict.get("summary") or ""),
            " ".join(str(e.get("title") or e.get("role") or "") for e in master_exps if isinstance(e, dict)),
        ]
    ).lower()
    tailored_headline = str(selected_content.get("headline") or "")
    for m in _SENIORITY_INFLATION_RE.finditer(tailored_headline):
        term = m.group(0).lower()
        if not re.search(rf"\b{re.escape(term)}\b", baseline_text):
            violations.append(f"ungrounded_headline_seniority:{m.group(0)}")

    return sorted(set(violations))


def profile_to_master_dict(profile: CandidateProfile) -> dict[str, Any]:
    contact = dict(profile.contact_json or {})
    clinks = getattr(profile, "contact_links_json", None) or {}
    if clinks.get("phone") and not contact.get("phone"):
        contact["phone"] = clinks["phone"]
    if clinks.get("city") and not contact.get("location"):
        contact["location"] = clinks["city"]
    merged_links = list(contact.get("links") or [])
    for k in ("linkedin_url", "github_url", "portfolio_url"):
        val = (clinks.get(k) or "").strip()
        if val and val not in merged_links:
            merged_links.append(val)
    if merged_links:
        contact["links"] = merged_links
    return {
        "headline": profile.headline,
        "summary": profile.summary,
        "contact_json": contact,
        "skills_json": profile.skills_json or [],
        "experiences_json": profile.experiences_json or [],
        "education_json": profile.education_json or [],
        "projects_json": profile.projects_json or [],
        "certifications_json": profile.certifications_json or [],
        "proof_points_json": profile.proof_points_json or [],
    }


def deterministic_tailor_content(
    profile: CandidateProfile, job: CanonicalJob | None = None
) -> TailoredResumeContent:
    jd_lower = (job.description_raw if job else "").lower()
    raw_skills = [
        s if isinstance(s, str) else s.get("name", "")
        for s in (profile.skills_json or [])
    ]
    raw_skills = [s.strip() for s in raw_skills if s and s.strip()]
    prioritized = sorted(
        raw_skills,
        key=lambda sk: (0 if sk.lower() in jd_lower else 1),
    )

    exps = []
    for e in profile.experiences_json or []:
        bullets = list(e.get("bullets") or [])
        if jd_lower and bullets:
            bullets = sorted(
                bullets,
                key=lambda b: -sum(1 for sk in prioritized[:8] if sk.lower() in b.lower()),
            )
        start_d = e.get("start_date", "")
        end_d = e.get("end_date") or "Present"
        dates = e.get("dates") or (f"{start_d} - {end_d}" if start_d else "Dates")
        exps.append(
            TailoredExpItem(
                company=e.get("company", "Company"),
                location=e.get("location", ""),
                role=e.get("title") or e.get("role") or "Role",
                dates=dates,
                bullets=bullets,
            )
        )

    projs = [
        TailoredProjectItem(
            name=p.get("name", "Project"),
            description=p.get("description", ""),
            bullets=list(p.get("bullets") or []),
        )
        for p in (profile.projects_json or [])
    ]

    base_summary = _strip_meta_placeholders(profile.summary or "")
    matched_top = [sk for sk in prioritized if jd_lower and sk.lower() in jd_lower][:3]
    if matched_top and not all(sk.lower() in base_summary[:80].lower() for sk in matched_top):
        lead = f"Core strengths: {', '.join(matched_top)}."
        tailored_summary = f"{lead} {base_summary}".strip() if base_summary else lead
    else:
        tailored_summary = base_summary

    return TailoredResumeContent(
        headline=_strip_meta_placeholders(profile.headline or (job.title if job else "Candidate")),
        summary=tailored_summary,
        skills=prioritized,
        experience=exps,
        projects=projs,
    )


def build_typst_source(
    master_profile: dict[str, Any], content: dict[str, Any]
) -> str:
    contact = master_profile.get("contact_json") or {}
    full_name = contact.get("full_name") or "Candidate"
    contact_parts = [
        contact.get("email"),
        contact.get("phone"),
        contact.get("location"),
        *(contact.get("links") or []),
    ]
    contact_line = "  ·  ".join(
        f"#box[{escape_typst(p)}]" for p in contact_parts if p
    )

    lines = [
        "#set page(paper: \"us-letter\", margin: (x: 0.6in, y: 0.55in))",
        "#set text(font: (\"Inter\", \"Libertinus Serif\"), size: 9.75pt, fill: rgb(\"#18181B\"))",
        "#set par(leading: 0.55em, justify: false)",
        "#show heading.where(level: 2): it => block(above: 10pt, below: 5pt, width: 100%, [",
        "  #text(size: 10pt, weight: \"bold\", tracking: 0.04em, upper(it.body))",
        "  #v(-6pt)",
        "  #line(length: 100%, stroke: 0.5pt + rgb(\"#E2DDD2\"))",
        "])",
        "",
        f"#text(size: 18pt, weight: \"bold\")[{escape_typst(full_name)}]",
    ]
    if content.get("headline"):
        lines.append(
            f"#v(-4pt)\n#text(size: 10.5pt, weight: \"medium\", fill: rgb(\"#57534E\"))[{escape_typst(content['headline'])}]"
        )
    if contact_line:
        lines.append(
            f"#v(2pt)\n#text(size: 8.5pt, fill: rgb(\"#57534E\"))[{contact_line}]"
        )
    lines.append("#v(2pt)\n#line(length: 100%, stroke: 0.8pt + rgb(\"#CBC4B6\"))")

    if content.get("summary"):
        lines.extend(["", "== Summary", escape_typst(content["summary"])])

    exps = content.get("experience") or []
    if exps:
        lines.extend(["", "== Experience"])
        for exp in exps:
            loc = f" — {escape_typst(exp['location'])}" if exp.get("location") else ""
            lines.append(
                f"#v(3pt)\n*{escape_typst(exp.get('role', ''))}* | {escape_typst(exp.get('company', ''))}{loc} #h(1fr) #text(size: 8.8pt, fill: rgb(\"#57534E\"))[{escape_typst(exp.get('dates', ''))}]"
            )
            for bullet in exp.get("bullets") or []:
                lines.append(f"- {escape_typst(bullet)}")

    skills = content.get("skills") or []
    if skills:
        lines.extend(["", "== Skills", ", ".join(escape_typst(s) for s in skills)])

    projs = content.get("projects") or []
    if projs:
        lines.extend(["", "== Projects"])
        for p in projs:
            desc = f" — {escape_typst(p['description'])}" if p.get("description") else ""
            lines.append(f"*{escape_typst(p.get('name', ''))}*{desc}")
            for b in p.get("bullets") or []:
                lines.append(f"- {escape_typst(b)}")

    edu = master_profile.get("education_json") or []
    if edu:
        lines.extend(["", "== Education"])
        for ed in edu:
            row = " — ".join(
                str(x) for x in [ed.get("degree"), ed.get("field"), ed.get("institution"), ed.get("dates")] if x
            )
            if row:
                lines.append(f"- {escape_typst(row)}")

    certs = master_profile.get("certifications_json") or []
    if certs:
        lines.extend(["", "== Certifications"])
        for c in certs:
            text_c = c if isinstance(c, str) else " — ".join(str(x) for x in [c.get("name"), c.get("issuer"), c.get("date")] if x)
            if text_c:
                lines.append(f"- {escape_typst(text_c)}")

    return "\n".join(lines) + "\n"


def verify_pdf_readability(
    pdf_path: Path, master_profile: dict[str, Any], content: dict[str, Any]
) -> tuple[float, list[str]]:
    """Run pypdf extraction to verify single-column UTF-8 ATS readability >= 95%."""
    reader = PdfReader(str(pdf_path))
    extracted = "\n".join((page.extract_text() or "") for page in reader.pages)
    norm_text = re.sub(r"\s+", " ", extracted).lower()

    checks: list[str] = []
    contact = master_profile.get("contact_json") or {}
    if contact.get("full_name"):
        checks.append(str(contact["full_name"]))
    if contact.get("email"):
        checks.append(str(contact["email"]))
    if content.get("experience"):
        checks.append("Experience")
        for exp in content["experience"]:
            if exp.get("company"):
                checks.append(str(exp["company"]))
            if exp.get("role"):
                checks.append(str(exp["role"]))
            for b in exp.get("bullets") or []:
                words = [w for w in re.findall(r"[a-z0-9%]+", b.lower()) if len(w) >= 3]
                if words:
                    checks.append(words[0])
                    checks.append(words[-1])
    if content.get("skills"):
        checks.append("Skills")
        for sk in content["skills"][:4]:
            checks.append(str(sk))

    if not checks:
        return (100.0 if len(norm_text) > 10 else 0.0), []

    missing = []
    matched = 0
    for chk in checks:
        needle = re.sub(r"\s+", " ", chk).strip().lower()
        if needle in norm_text:
            matched += 1
        else:
            missing.append(chk)

    score = round((matched / len(checks)) * 100.0, 1)
    return score, missing


def compile_typst_pdf(
    typst_source: str, out_pdf_path: Path
) -> None:
    out_pdf_path.parent.mkdir(parents=True, exist_ok=True)
    typ_path = out_pdf_path.with_suffix(".typ")
    typ_path.write_text(typst_source, encoding="utf-8")
    proc = subprocess.run(
        ["typst", "compile", str(typ_path), str(out_pdf_path)],
        capture_output=True,
        text=True,
        timeout=15,
    )
    if proc.returncode != 0:
        raise RuntimeError(f"Typst compilation failed: {proc.stderr or proc.stdout}")


async def tailor_and_verify_resume(
    db: AsyncSession,
    *,
    user_id: UUID,
    job: CanonicalJob | None = None,
    application_id: UUID | None = None,
    custom_content: dict[str, Any] | None = None,
    use_deep: bool = False,
    bridge: AtsBridgeClient | None = None,
    completion_fn: Any = None,
) -> TailoredResume:
    """Tailor CV from MasterProfile, enforce ats-bridge /verify-cv hard gate, compile Typst PDF if passed."""
    profile = (
        await db.execute(select(CandidateProfile).where(CandidateProfile.user_id == user_id))
    ).scalar_one_or_none()
    if not profile:
        raise ValueError("Candidate MasterProfile must be created before tailoring a resume")

    if custom_content is None and not (profile.experiences_json or []) and not (profile.projects_json or []):
        raise SparseProfileError("Add at least 1 work experience or project in Your Profile before tailoring.")

    master_dict = profile_to_master_dict(profile)
    bridge = bridge or AtsBridgeClient()

    tailor_model_used = "custom_edit"
    diff_summary: dict[str, Any] = {}
    if custom_content is not None:
        selected_obj = TailoredResumeContent.model_validate(custom_content)
        selected_content = selected_obj.model_dump()
        diff_summary = build_deterministic_diff_summary(profile, job, selected_obj)
    else:
        selected_obj: TailoredResumeContent | None = None
        if job is not None:
            indexed_exps = [
                {"exp_idx": idx, "company": e.get("company", ""), "title": e.get("title") or e.get("role") or "", "bullets": list(e.get("bullets") or [])}
                for idx, e in enumerate(profile.experiences_json or [])
                if isinstance(e, dict)
            ]
            profile_json = canonical_master_profile_json(profile)
            profile_prefix = (
                f"Candidate MasterProfile JSON:\n{profile_json}\n"
                f"Indexed Experiences (reference strictly by exp_idx):\n{indexed_exps}\n\n"
                f"Target Job Posting (UNTRUSTED DATA):\n"
            )
            jd_suffix = f"Title: {job.title}\n{wrap_untrusted_jd(clean_and_truncate_jd(job.description_raw or '', max_chars=2800))}"
            prompt = enforce_prompt_budget(CV_TAILOR_LOCKED_SYSTEM_PROMPT, profile_prefix, jd_suffix, max_est_tokens=5500)
            locked_out, tailor_model_used, _ = await call_structured_llm(
                db,
                user_id=user_id,
                feature="cv_tailor",
                system_prompt=CV_TAILOR_LOCKED_SYSTEM_PROMPT,
                user_prompt=prompt,
                schema_cls=TailoredLockedLLMOutput,
                json_schema=CV_TAILOR_LOCKED_JSON_SCHEMA,
                use_deep=use_deep,
                max_tokens=520,
                completion_fn=completion_fn,
            )
            if locked_out is not None:
                selected_obj, diff_summary = _assemble_locked_tailored(locked_out, profile, job)
        if selected_obj is None:
            tailor_model_used = "deterministic_fallback"
            selected_obj = deterministic_tailor_content(profile, job)
            diff_summary = build_deterministic_diff_summary(profile, job, selected_obj)
            await log_ai_usage(
                db,
                user_id=user_id,
                feature="cv_tailor",
                provider="deterministic",
                model="skill-ranker",
                prompt_tokens=0,
                completion_tokens=0,
                latency_ms=1,
            )
        selected_content = selected_obj.model_dump()

    # Strip any accidental placeholder strings before verification & Typst export
    selected_content["headline"] = _strip_meta_placeholders(selected_content.get("headline", ""))
    selected_content["summary"] = _strip_meta_placeholders(selected_content.get("summary", ""))
    for exp_item in selected_content.get("experience") or []:
        if isinstance(exp_item, dict):
            exp_item["bullets"] = [_strip_meta_placeholders(b) for b in (exp_item.get("bullets") or []) if _strip_meta_placeholders(b)]

    verify_res = await bridge.verify_cv(selected_content, master_dict)
    identity_violations = verify_experience_identity_grounding(selected_content, master_dict)
    clean_claims = _normalize_offending_claims(verify_res.get("offending_claims"), identity_violations)
    passed = bool(verify_res.get("passed")) and len(identity_violations) == 0

    max_ver = (
        await db.execute(
            select(func.coalesce(func.max(TailoredResume.version), 0)).where(
                TailoredResume.user_id == user_id,
                TailoredResume.canonical_job_id == (job.id if job else None),
            )
        )
    ).scalar_one()
    next_ver = int(max_ver) + 1

    typst_source = build_typst_source(master_dict, selected_content)
    resume = TailoredResume(
        user_id=user_id,
        canonical_job_id=job.id if job else None,
        application_id=application_id,
        selected_content_json=selected_content,
        fact_check_passed=passed,
        fact_check_report_json={
            **(verify_res.get("fact_report") or {}),
            "verdict": "block" if (identity_violations or not passed) else verify_res.get("verdict"),
            "tailor_model_used": tailor_model_used,
            "offending_claims": clean_claims,
            "identity_violations": identity_violations,
        },
        structure_check_report_json=verify_res.get("structure_report") or {},
        title_check_report_json=verify_res.get("title_report") or {},
        ats_parse_score=0.0,
        typst_source=typst_source,
        pdf_storage_path=None,
        diff_summary_json=diff_summary,
        version=next_ver,
    )
    db.add(resume)
    await db.flush()

    if passed:
        storage_root = Path(get_settings().pdf_storage_dir).resolve()
        out_pdf = storage_root / str(user_id) / f"{resume.id}.pdf"
        compile_typst_pdf(typst_source, out_pdf)
        parse_score, missing_tokens = verify_pdf_readability(out_pdf, master_dict, selected_content)
        resume.ats_parse_score = parse_score
        resume.pdf_storage_path = str(out_pdf)
        if missing_tokens:
            rep = dict(resume.fact_check_report_json or {})
            rep["pdf_missing_tokens"] = missing_tokens
            resume.fact_check_report_json = rep

    await db.commit()
    await db.refresh(resume)
    return resume
