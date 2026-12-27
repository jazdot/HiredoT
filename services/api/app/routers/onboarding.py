"""Phase 11 Unified Progressive Onboarding, Resume Quick-Parse, Watchlist Sync & Readiness."""
from datetime import UTC, datetime, timedelta
import io
import re
from typing import Any, Literal
from uuid import UUID

from docx import Document as DocxDocument
import time
from uuid import uuid4
from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from pypdf import PdfReader
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import flag_modified

from app.ai.calibration import extract_jd_skills
from app.ai.llm_router import generate_embeddings_batch
from app.ingestion.discovery import get_user_discovery_status, set_user_discovery_status
from app.ingestion.resume_vault import apply_parsed_resume_to_profile, save_uploaded_resume_file
from app.ingestion.domain_ats_registry import get_curated_companies_for_domain
from app.ingestion.resume_parser import (
    DOMAIN_ROLE_SUGGESTIONS as PARSER_DOMAIN_ROLES,
    extract_pdf_links,
    extract_resume_deterministic,
    extract_text_layout_aware,
)
from app.ai.matching import _role_tokens, compute_canonical_match, extract_profile_skills
from app.ai.pipeline import _profile_to_text
from app.ingestion.role_taxonomy import detect_domain_bucket
from app.core.database import get_db
from app.core.ssrf import validate_public_http_url
from app.core.security import get_current_user, require_scopes, require_candidate_scopes, require_employer_or_admin
from app.ingestion.ats_bridge_client import AtsBridgeClient
from app.models.auth import User
from app.models.jobs import CanonicalJob, Company, CompanyWatchlist
from app.models.observability import EmployerProfile
from app.models.pipeline import Application, Interview, TailoredResume
from app.models.profile import CandidateProfile, StarStory
from app.schemas.ai import ProfileOut

router = APIRouter(prefix="/api/v1/onboarding", tags=["onboarding"])

MAX_RESUME_BYTES = 5 * 1024 * 1024  # 5 MB strict cap

DOMAIN_ROLE_SUGGESTIONS: dict[str, list[str]] = {
    "cloud_devops": ["Staff SRE", "Cloud Platform Engineer", "Kubernetes Infrastructure Engineer", "DevOps Architect"],
    "backend": ["Staff Backend Engineer", "Distributed Systems Engineer", "Senior Python/FastAPI Engineer", "Principal API Architect"],
    "fullstack": ["Senior Fullstack Engineer", "Product Infrastructure Engineer", "Staff TypeScript + React Engineer"],
    "ai_ml": ["Applied GenAI Engineer", "ML Systems Engineer", "LLM Infrastructure Engineer", "RAG Platform Lead"],
    "robotics": ["Robotics Software Engineer", "ROS2 Navigation Engineer", "Autonomy Perception Engineer"],
    "telecom_5g": ["5G Core Systems Engineer", "OpenRAN Platform Architect", "Telecom Cloud & AI Engineer"],
    "product": ["Technical Product Manager", "Staff Platform PM", "AI Product Lead"],
    "sales_gtm": ["Enterprise Solutions Architect", "Technical Sales Engineer", "Founding GTM Lead"],
    "custom": ["Senior Software Engineer", "Staff Systems Engineer", "Solutions Architect"],
}

_EMAIL_RE = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
_PHONE_RE = re.compile(r"(?:\+?\d[\d\s\-().]{7,}\d)")
_LINKEDIN_RE = re.compile(r"https?://(?:www\.)?linkedin\.com/in/[A-Za-z0-9_-]+/?", re.I)
_GITHUB_RE = re.compile(r"https?://(?:www\.)?github\.com/[A-Za-z0-9_-]+/?", re.I)
_YRS_RE = re.compile(r"(\d{1,2})\+?\s*(?:years?|yrs?)\b", re.I)


def _infer_domain(text_lower: str) -> str:
    if any(k in text_lower for k in ("5g", "3gpp", "openran", "ran ", "core network")):
        return "telecom_5g"
    if any(k in text_lower for k in ("ros2", "robotics", "gazebo", "slam", "lidar")):
        return "robotics"
    if any(k in text_lower for k in ("llm", "pytorch", "tensorflow", "rag", "pgvector", "vllm", "onnx")):
        return "ai_ml"
    if any(k in text_lower for k in ("kubernetes", "terraform", "devops", "sre", "ci/cd")):
        return "cloud_devops"
    if any(k in text_lower for k in ("react", "next.js", "typescript", "tailwind")) and any(
        k in text_lower for k in ("fastapi", "node", "postgres", "backend")
    ):
        return "fullstack"
    if any(k in text_lower for k in ("fastapi", "django", "distributed", "microservices", "postgresql")):
        return "backend"
    return "custom"


def _infer_seniority(years_exp: int | None, text_lower: str) -> str:
    if "principal" in text_lower or "staff" in text_lower or (years_exp is not None and years_exp >= 7):
        return "staff_principal"
    if "vp" in text_lower or "head of" in text_lower or "director" in text_lower or "lead" in text_lower:
        return "lead_exec"
    if "senior" in text_lower or (years_exp is not None and years_exp >= 4):
        return "senior"
    if "junior" in text_lower or "intern" in text_lower or (years_exp is not None and years_exp <= 1):
        return "junior"
    return "mid"


def _extract_resume_draft(raw_text: str, user_name: str, user_email: str) -> dict[str, Any]:
    lines = [re.sub(r"\s+", " ", ln).strip() for ln in raw_text.splitlines() if ln.strip()]
    text_blob = "\n".join(lines)
    text_lower = text_blob.lower()

    email_m = _EMAIL_RE.search(text_blob)
    phone_m = _PHONE_RE.search(text_blob)
    li_m = _LINKEDIN_RE.search(text_blob)
    gh_m = _GITHUB_RE.search(text_blob)
    yrs_matches = [int(y) for y in _YRS_RE.findall(text_blob) if 0 <= int(y) <= 45]
    years_exp = max(yrs_matches) if yrs_matches else None

    skills = extract_jd_skills(text_blob, limit=14)
    domain = _infer_domain(text_lower)
    seniority = _infer_seniority(years_exp, text_lower)

    full_name = user_name
    if lines and 2 <= len(lines[0].split()) <= 4 and "@" not in lines[0] and len(lines[0]) <= 48:
        full_name = lines[0]

    headline = ""
    for ln in lines[1:6]:
        if 8 <= len(ln) <= 95 and "@" not in ln and "http" not in ln.lower():
            headline = ln
            break
    if not headline:
        headline = DOMAIN_ROLE_SUGGESTIONS.get(domain, ["Software Engineer"])[0]

    bullets = [ln.lstrip("-•* ").strip() for ln in lines if ln.startswith(("-", "•", "*")) and len(ln) > 16][:6]
    experiences: list[dict[str, Any]] = []
    if bullets:
        experiences.append(
            {
                "company": "Parsed Experience",
                "location": "",
                "title": headline[:80],
                "dates": f"{years_exp or 3}+ yrs",
                "bullets": bullets[:4],
            }
        )

    edu_lines = [
        ln for ln in lines if any(k in ln.lower() for k in ("b.s.", "b.tech", "m.s.", "m.tech", "bachelor", "master", "university"))
    ][:3]
    education = [{"degree": ln[:120], "field": "", "institution": "", "dates": ""} for ln in edu_lines]

    return {
        "full_name": full_name,
        "headline": headline,
        "summary": " ".join(lines[1:4])[:400],
        "domain": domain,
        "years_experience": years_exp,
        "seniority_band": seniority,
        "skills": skills,
        "target_roles": DOMAIN_ROLE_SUGGESTIONS.get(domain, DOMAIN_ROLE_SUGGESTIONS["custom"])[:3],
        "experiences": experiences,
        "education": education,
        "projects": [],
        "contact_links": {
            "email": email_m.group(0) if email_m else user_email,
            "phone": phone_m.group(0).strip() if phone_m else "",
            "city": "",
            "linkedin_url": li_m.group(0) if li_m else "",
            "github_url": gh_m.group(0) if gh_m else "",
            "portfolio_url": "",
        },
        "raw_chars": len(raw_text),
    }


def _compute_candidate_readiness(
    profile: CandidateProfile, watchlist_count: int, stories_count: int
) -> tuple[int, list[dict[str, Any]]]:
    completed_jits = set(profile.completed_jit_modules or [])
    items = [
        {
            "id": "core_profile",
            "label": "Profile & Field",
            "completed": bool(profile.headline.strip() and (profile.skills_json or [])),
            "target_route": "/ops?tab=profile",
            "jit_module": None,
        },
        {
            "id": "target_compass",
            "label": "Target Roles & Cities",
            "completed": bool((profile.target_roles or []) and ((profile.work_modes or []) or (profile.target_locations or []))),
            "target_route": "/ops?tab=profile",
            "jit_module": None,
        },
        {
            "id": "dream_watchlist",
            "label": "Tracked Companies",
            "completed": watchlist_count > 0,
            "target_route": "/ops?tab=crm",
            "jit_module": None,
        },
        {
            "id": "feed_comp",
            "label": "Salary & Notice Period",
            "completed": ("feed_comp" in completed_jits) or (profile.min_salary is not None),
            "target_route": "/feed",
            "jit_module": "feed_comp",
        },
        {
            "id": "studio_proof",
            "label": "Resume & Interview Stories",
            "completed": ("studio_proof" in completed_jits) or bool(profile.experiences_json) or stories_count > 0,
            "target_route": "/studio",
            "jit_module": "studio_proof",
        },
        {
            "id": "pipeline_sync",
            "label": "Preferences & Alerts",
            "completed": ("eval_rules" in completed_jits) or ("pipeline_sync" in completed_jits) or bool(profile.deal_breakers_json),
            "target_route": "/pipeline",
            "jit_module": "pipeline_sync",
        },
    ]
    done = sum(1 for it in items if it["completed"])
    score = int(round((done / len(items)) * 100))
    return score, items


class RoleSwitchRequest(BaseModel):
    role: Literal["candidate", "employer"]


class CandidateOnboardingPatch(BaseModel):
    domain: str | None = None
    seniority_band: str | None = None
    search_tempo: str | None = None
    notice_period_days: int | None = Field(default=None, ge=0, le=365)
    years_experience: int | None = Field(default=None, ge=0, le=60)
    headline: str | None = None
    summary: str | None = None
    target_roles: list[str] | None = None
    target_locations: list[str] | None = None
    work_modes: list[str] | None = None
    min_salary: int | None = Field(default=None, ge=0)
    salary_currency: str | None = None
    visa_status: str | None = None
    skills_json: list[Any] | None = None
    experiences_json: list[dict[str, Any]] | None = None
    education_json: list[dict[str, Any]] | None = None
    projects_json: list[dict[str, Any]] | None = None
    certifications_json: list[Any] | None = None
    proof_points_json: list[Any] | None = None
    deal_breakers_json: dict[str, Any] | None = None
    contact_links_json: dict[str, Any] | None = None
    preferred_ai_lane: Literal["hiredot-fast", "hiredot-deep", "byok"] | None = None
    alert_prefs_json: dict[str, Any] | None = None
    onboarding_step: int | None = Field(default=None, ge=0, le=10)
    complete_onboarding: bool | None = None
    complete_jit_module: str | None = None
    watchlist_company_ids: list[UUID] | None = None
    custom_watchlist_companies: list[str] | None = None


class EmployerOnboardingPatch(BaseModel):
    company_name: str | None = Field(default=None, min_length=1, max_length=255)
    domain: str | None = Field(default=None, min_length=2, max_length=255)
    industry: str | None = None
    team_size: str | None = None
    hiring_locations: list[str] | None = None
    ats_board_url: str | None = None
    preview_ats: bool = False
    sla_committed_days: int | None = Field(default=None, ge=1, le=30)
    default_stages_json: list[str] | None = None
    screening_defaults_json: dict[str, Any] | None = None
    complete_onboarding: bool | None = None
    complete_jit_module: str | None = None


@router.post("/parse-resume")
async def parse_resume_upload(
    file: UploadFile = File(...),
    async_mode: bool = Query(default=False),
    auto_apply: bool = Query(default=True),
    user: User = Depends(require_candidate_scopes("profile:write")),
    db: AsyncSession = Depends(get_db),
):
    filename = (file.filename or "").lower()
    raw = await file.read(MAX_RESUME_BYTES + 1)
    if len(raw) > MAX_RESUME_BYTES:
        raise HTTPException(status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, detail="Resume exceeds 5 MB limit")
    if not raw:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Empty file uploaded")

    try:
        extracted_text = extract_text_layout_aware(raw, filename)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Could not read document: {exc}") from exc

    if not extracted_text.strip():
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No selectable text found in uploaded document")

    pdf_links = extract_pdf_links(raw, filename)
    preview = extract_resume_deterministic(extracted_text, user.full_name, user.email, pdf_links=pdf_links)
    prof = (await db.execute(select(CandidateProfile).where(CandidateProfile.user_id == user.id))).scalar_one_or_none()
    if not prof:
        prof = CandidateProfile(user_id=user.id, contact_json={"full_name": user.full_name, "email": user.email})
        db.add(prof)
        await db.flush()
    uploaded_meta = save_uploaded_resume_file(
        prof,
        raw_bytes=raw,
        original_filename=file.filename or "resume.pdf",
        content_type=file.content_type,
        extracted_text=extracted_text,
    )
    if auto_apply:
        apply_parsed_resume_to_profile(prof, preview, user, replace_profile=True, sync_location=True)
    await db.commit()
    preview["uploaded_resume"] = uploaded_meta
    if not async_mode:
        return preview

    from app.workers.tasks import enqueue_ai_task, set_ai_task_state

    task_id = str(uuid4())
    await set_ai_task_state(
        task_id,
        {
            "task_id": task_id,
            "user_id": str(user.id),
            "status": "queued",
            "stage": "Reading your resume with AI...",
            "started_at": time.time(),
            "result": preview,
        },
    )
    await enqueue_ai_task("task_parse_resume_llm", task_id, str(user.id), extracted_text[:8000], auto_apply, pdf_links)
    return JSONResponse(
        status_code=status.HTTP_202_ACCEPTED,
        content={
            "task_id": task_id,
            "status": "queued",
            "stage": "Reading your resume with AI...",
            "poll_url": f"/api/v1/onboarding/parse-resume/tasks/{task_id}",
            "preview": preview,
        },
    )


@router.get("/parse-resume/tasks/{task_id}")
async def get_parse_resume_task_status(
    task_id: str,
    user: User = Depends(require_candidate_scopes("profile:write")),
) -> dict[str, Any]:
    from app.workers.tasks import get_ai_task_state

    state = await get_ai_task_state(task_id)
    if not state or state.get("user_id") != str(user.id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Resume parse task not found")
    end_ts = state.get("finished_at") or time.time()
    return {
        "task_id": task_id,
        "status": state.get("status", "queued"),
        "stage": state.get("stage", ""),
        "elapsed_ms": max(0, int((end_ts - state.get("started_at", end_ts)) * 1000)),
        "result": state.get("result"),
        "parser_used": state.get("parser_used"),
        "error": state.get("error"),
    }


@router.get("/state")
async def get_onboarding_state(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    now = datetime.now(UTC)
    profile = (await db.execute(select(CandidateProfile).where(CandidateProfile.user_id == user.id))).scalar_one_or_none()
    if profile is None:
        profile = CandidateProfile(
            user_id=user.id,
            contact_json={"full_name": user.full_name, "email": user.email},
            contact_links_json={"city": "", "phone": "", "linkedin_url": "", "github_url": "", "portfolio_url": ""},
        )
        db.add(profile)
        await db.commit()
        await db.refresh(profile)

    watchlist_ids = set(
        (await db.execute(select(CompanyWatchlist.company_id).where(CompanyWatchlist.user_id == user.id))).scalars().all()
    )
    stories_count = int(
        (await db.execute(select(func.count(StarStory.id)).where(StarStory.user_id == user.id))).scalar_one() or 0
    )

    curated = get_curated_companies_for_domain(profile.domain, profile.target_roles, profile.skills_json)
    seeded_companies: list[Company] = []
    for entry in curated:
        c_row = (
            await db.execute(
                select(Company).where(or_(Company.slug == entry["slug"], func.lower(Company.name) == entry["name"].lower()))
            )
        ).scalars().first()
        if not c_row:
            c_row = Company(
                slug=entry["slug"],
                name=entry["name"],
                domain=entry["domain"],
                ats_provider=entry["ats_provider"],
            )
            db.add(c_row)
            await db.flush()
        seeded_companies.append(c_row)
    await db.commit()
    seen_cids = {c.id for c in seeded_companies}
    if watchlist_ids:
        wl_rows = (await db.execute(select(Company).where(Company.id.in_(watchlist_ids)))).scalars().all()
        for c_row in wl_rows:
            if c_row.id not in seen_cids:
                seeded_companies.append(c_row)
                seen_cids.add(c_row.id)
    recommended_companies = [
        {
            "id": str(c.id),
            "slug": c.slug,
            "name": c.name,
            "domain": c.domain,
            "ats_provider": c.ats_provider,
            "on_time_sla_badge": c.on_time_sla_badge,
            "watchlisted": c.id in watchlist_ids,
        }
        for c in seeded_companies[:18]
    ]

    emp_profile = (await db.execute(select(EmployerProfile).where(EmployerProfile.user_id == user.id))).scalar_one_or_none()
    emp_out = None
    if emp_profile:
        comp = await db.get(Company, emp_profile.company_id)
        emp_out = {
            "id": str(emp_profile.id),
            "company_id": str(emp_profile.company_id),
            "company_name": comp.name if comp else "",
            "domain": emp_profile.verified_domain,
            "industry": emp_profile.industry,
            "team_size": emp_profile.team_size,
            "hiring_locations": emp_profile.hiring_locations,
            "ats_board_url": emp_profile.ats_board_url,
            "sla_committed_days": emp_profile.sla_committed_days,
            "default_stages_json": emp_profile.default_stages_json,
            "screening_defaults_json": emp_profile.screening_defaults_json,
            "on_time_sla_badge": comp.on_time_sla_badge if comp else False,
            "onboarding_completed": emp_profile.onboarding_completed_at is not None,
            "completed_jit_modules": emp_profile.completed_jit_modules or [],
        }

    is_employer = user.role == "employer"
    if is_employer:
        emp_items = [
            {"id": "company_identity", "label": "Company Identity", "completed": bool(emp_profile), "target_route": "/employer", "jit_module": None},
            {"id": "ats_source", "label": "ATS Sync or Direct Post", "completed": bool(emp_profile and emp_profile.ats_board_url), "target_route": "/employer", "jit_module": None},
            {"id": "sla_pledge", "label": "Verified On-Time SLA", "completed": bool(emp_profile and emp_profile.sla_committed_days <= 14), "target_route": "/employer", "jit_module": None},
            {"id": "employer_pipeline", "label": "Screening & Hiring Stages", "completed": "employer_pipeline" in set((emp_profile.completed_jit_modules if emp_profile else []) or []), "target_route": "/employer", "jit_module": "employer_pipeline"},
        ]
        emp_done = sum(1 for it in emp_items if it["completed"])
        readiness_score = int(round((emp_done / len(emp_items)) * 100))
        readiness_items = emp_items
        completed = bool(emp_profile and emp_profile.onboarding_completed_at is not None)
        completed_jits = list((emp_profile.completed_jit_modules if emp_profile else []) or [])
    else:
        readiness_score, readiness_items = _compute_candidate_readiness(profile, len(watchlist_ids), stories_count)
        completed = profile.onboarding_completed_at is not None
        completed_jits = list(profile.completed_jit_modules or [])

    from app.ai.matching import compute_canonical_match_light
    live_jobs_count = int((await db.execute(select(func.count(CanonicalJob.id)).where(CanonicalJob.status == "live"))).scalar_one() or 0)
    matched_jobs_count = 0
    if profile.target_roles or profile.skills_json or profile.profile_embedding is not None:
        p_skills = extract_profile_skills(profile)
        p_rt = _role_tokens(profile)
        p_bucket = detect_domain_bucket(getattr(profile, "domain", None), profile.target_roles, p_skills, profile.headline)
        p_locs = list(profile.target_locations or [])
        if profile.profile_embedding is not None:
            pvec = list(profile.profile_embedding)
            dist_e = CanonicalJob.embedding.cosine_distance(pvec)
            lrows = (
                await db.execute(
                    select(
                        CanonicalJob.title, func.left(CanonicalJob.description_raw, 1200),
                        CanonicalJob.location_raw, CanonicalJob.location_country, CanonicalJob.work_mode,
                        CanonicalJob.min_exp_years, CanonicalJob.first_seen_at, Company.name, (1.0 - dist_e),
                    )
                    .join(Company, CanonicalJob.company_id == Company.id)
                    .where(CanonicalJob.status == "live", CanonicalJob.embedding.is_not(None))
                    .order_by(dist_e)
                    .limit(350)
                )
            ).all()
            for r in lrows:
                if compute_canonical_match_light(
                    title=r[0], description_head=r[1] or "", location_raw=r[2], location_country=r[3],
                    work_mode=r[4], min_exp_years=r[5], first_seen_at=r[6], company_name=r[7] or "",
                    vec_sim=float(r[8] or 0.0), profile=profile, now=now,
                    pre_bucket=p_bucket, pre_role_tokens=p_rt, pre_skills=p_skills, pre_eff_locs=p_locs,
                ).passes_best_match_gate:
                    matched_jobs_count += 1
        else:
            lrows = (
                await db.execute(
                    select(
                        CanonicalJob.title, func.left(CanonicalJob.description_raw, 1200),
                        CanonicalJob.location_raw, CanonicalJob.location_country, CanonicalJob.work_mode,
                        CanonicalJob.min_exp_years, CanonicalJob.first_seen_at, Company.name,
                    )
                    .join(Company, CanonicalJob.company_id == Company.id)
                    .where(CanonicalJob.status == "live")
                    .order_by(CanonicalJob.first_seen_at.desc())
                    .limit(350)
                )
            ).all()
            for r in lrows:
                if compute_canonical_match_light(
                    title=r[0], description_head=r[1] or "", location_raw=r[2], location_country=r[3],
                    work_mode=r[4], min_exp_years=r[5], first_seen_at=r[6], company_name=r[7] or "",
                    vec_sim=0.0, profile=profile, now=now,
                    pre_bucket=p_bucket, pre_role_tokens=p_rt, pre_skills=p_skills, pre_eff_locs=p_locs,
                ).passes_best_match_gate:
                    matched_jobs_count += 1
    else:
        matched_jobs_count = live_jobs_count
    avg_ats_parse_raw = (
        await db.execute(
            select(func.avg(TailoredResume.ats_parse_score)).where(
                TailoredResume.user_id == user.id,
                TailoredResume.fact_check_passed.is_(True),
            )
        )
    ).scalar_one_or_none()
    avg_ats_parse_score = round(min(100.0, float(avg_ats_parse_raw)), 1) if avg_ats_parse_raw is not None else None
    active_applications_count = int(
        (
            await db.execute(
                select(func.count(Application.id)).where(
                    Application.user_id == user.id,
                    Application.stage.notin_(("rejected", "ghosted", "withdrawn")),
                )
            )
        ).scalar_one()
        or 0
    )
    upcoming_interviews_count = int(
        (
            await db.execute(
                select(func.count(Interview.id)).where(
                    Interview.user_id == user.id,
                    Interview.scheduled_at >= now,
                )
            )
        ).scalar_one()
        or 0
    )
    active_discovery = await get_user_discovery_status(user.id)
    fresh_jobs_count = int(
        (
            await db.execute(
                select(func.count(CanonicalJob.id)).where(
                    CanonicalJob.status == "live",
                    CanonicalJob.first_seen_at >= now - timedelta(hours=2),
                )
            )
        ).scalar_one()
        or 0
    )

    return {
        "role": user.role,
        "onboarding_completed": completed,
        "onboarding_step": profile.onboarding_step,
        "completed_jit_modules": completed_jits,
        "readiness_score": readiness_score,
        "readiness_items": readiness_items,
        "recommended_companies": recommended_companies,
        "recommended_roles": PARSER_DOMAIN_ROLES.get(profile.domain, DOMAIN_ROLE_SUGGESTIONS.get(profile.domain, DOMAIN_ROLE_SUGGESTIONS["custom"])),
        "watchlist_company_ids": [str(cid) for cid in watchlist_ids],
        "live_jobs_count": live_jobs_count,
        "matched_jobs_count": matched_jobs_count,
        "fresh_jobs_count": fresh_jobs_count,
        "avg_ats_parse_score": avg_ats_parse_score,
        "active_applications_count": active_applications_count,
        "upcoming_interviews_count": upcoming_interviews_count,
        "active_discovery": active_discovery,
        "profile": ProfileOut.model_validate(profile).model_dump(mode="json"),
        "employer_profile": emp_out,
    }


@router.post("/role")
async def switch_onboarding_role(
    payload: RoleSwitchRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    if user.role in ("admin", "guest"):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Role cannot be switched for this account type")
    user.role = payload.role
    if payload.role == "candidate":
        prof = (await db.execute(select(CandidateProfile).where(CandidateProfile.user_id == user.id))).scalar_one_or_none()
        if not prof:
            db.add(CandidateProfile(user_id=user.id, contact_json={"full_name": user.full_name, "email": user.email}))
    await db.commit()
    await db.refresh(user)
    return {"role": user.role}


@router.patch("/candidate")
async def update_candidate_onboarding(
    payload: CandidateOnboardingPatch,
    user: User = Depends(require_candidate_scopes("profile:write")),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    now = datetime.now(UTC)
    profile = (await db.execute(select(CandidateProfile).where(CandidateProfile.user_id == user.id))).scalar_one_or_none()
    if not profile:
        profile = CandidateProfile(user_id=user.id, contact_json={"full_name": user.full_name, "email": user.email})
        db.add(profile)
        await db.flush()

    data = payload.model_dump(
        exclude_unset=True,
        exclude={"complete_onboarding", "complete_jit_module", "watchlist_company_ids", "custom_watchlist_companies"},
    )
    for k, v in data.items():
        setattr(profile, k, v)

    if payload.contact_links_json is not None:
        cjson = dict(profile.contact_json or {"full_name": user.full_name, "email": user.email})
        links = [
            str(payload.contact_links_json.get(lk) or "").strip()
            for lk in ("linkedin_url", "github_url", "portfolio_url")
        ]
        links = [ln for ln in links if ln]
        cjson["phone"] = payload.contact_links_json.get("phone") or cjson.get("phone", "")
        cjson["location"] = payload.contact_links_json.get("city") or cjson.get("location", "")
        if links:
            cjson["links"] = links
        profile.contact_json = cjson
        flag_modified(profile, "contact_json")

    if payload.deal_breakers_json is not None and "exclude_keywords" in payload.deal_breakers_json:
        profile.exclude_keywords = [
            str(k).strip() for k in (payload.deal_breakers_json.get("exclude_keywords") or []) if str(k).strip()
        ]

    if payload.complete_jit_module:
        jits = list(profile.completed_jit_modules or [])
        if payload.complete_jit_module not in jits:
            jits.append(payload.complete_jit_module)
        profile.completed_jit_modules = jits
        flag_modified(profile, "completed_jit_modules")

    if payload.complete_onboarding:
        profile.onboarding_completed_at = profile.onboarding_completed_at or now
        profile.onboarding_step = max(profile.onboarding_step or 0, 3)

    if payload.watchlist_company_ids is not None or payload.custom_watchlist_companies is not None:
        target_ids: list[UUID] = list(payload.watchlist_company_ids or [])
        for cname in payload.custom_watchlist_companies or []:
            clean_name = cname.strip()
            if not clean_name:
                continue
            slug = re.sub(r"[^a-z0-9]+", "-", clean_name.lower()).strip("-")[:80] or "company"
            comp = (
                await db.execute(
                    select(Company).where(or_(Company.slug == slug, func.lower(Company.name) == clean_name.lower()))
                )
            ).scalars().first()
            if not comp:
                comp = Company(slug=slug, name=clean_name)
                db.add(comp)
                await db.flush()
            target_ids.append(comp.id)

        existing_ids = set(
            (await db.execute(select(CompanyWatchlist.company_id).where(CompanyWatchlist.user_id == user.id))).scalars().all()
        )
        for cid in target_ids:
            if cid not in existing_ids:
                comp = await db.get(Company, cid)
                if comp:
                    db.add(CompanyWatchlist(user_id=user.id, company_id=cid))
                    comp.watchlist_count += 1
                    existing_ids.add(cid)

    _pvecs, _ = await generate_embeddings_batch(db, user.id, [_profile_to_text(profile)], allow_system_embed=True)
    if _pvecs:
        profile.profile_embedding = _pvecs[0]
    await db.commit()
    await db.refresh(profile)

    watchlist_ids = (
        await db.execute(select(CompanyWatchlist.company_id).where(CompanyWatchlist.user_id == user.id))
    ).scalars().all()
    stories_count = int(
        (await db.execute(select(func.count(StarStory.id)).where(StarStory.user_id == user.id))).scalar_one() or 0
    )
    readiness_score, readiness_items = _compute_candidate_readiness(profile, len(watchlist_ids), stories_count)

    from app.ai.matching import compute_canonical_match_light
    _ps = extract_profile_skills(profile)
    _prt = _role_tokens(profile)
    _pb = detect_domain_bucket(getattr(profile, "domain", None), profile.target_roles, _ps, profile.headline)
    _plocs = list(profile.target_locations or [])
    matched_jobs_count = 0
    if profile.profile_embedding is not None:
        _pvec = list(profile.profile_embedding)
        _de = CanonicalJob.embedding.cosine_distance(_pvec)
        _lrows = (
            await db.execute(
                select(
                    CanonicalJob.title, func.left(CanonicalJob.description_raw, 1200),
                    CanonicalJob.location_raw, CanonicalJob.location_country, CanonicalJob.work_mode,
                    CanonicalJob.min_exp_years, CanonicalJob.first_seen_at, Company.name, (1.0 - _de),
                )
                .join(Company, CanonicalJob.company_id == Company.id)
                .where(CanonicalJob.status == "live", CanonicalJob.embedding.is_not(None))
                .order_by(_de)
                .limit(350)
            )
        ).all()
        for r in _lrows:
            if compute_canonical_match_light(
                title=r[0], description_head=r[1] or "", location_raw=r[2], location_country=r[3],
                work_mode=r[4], min_exp_years=r[5], first_seen_at=r[6], company_name=r[7] or "",
                vec_sim=float(r[8] or 0.0), profile=profile, now=now,
                pre_bucket=_pb, pre_role_tokens=_prt, pre_skills=_ps, pre_eff_locs=_plocs,
            ).passes_best_match_gate:
                matched_jobs_count += 1
    else:
        _lrows = (
            await db.execute(
                select(
                    CanonicalJob.title, func.left(CanonicalJob.description_raw, 1200),
                    CanonicalJob.location_raw, CanonicalJob.location_country, CanonicalJob.work_mode,
                    CanonicalJob.min_exp_years, CanonicalJob.first_seen_at, Company.name,
                )
                .join(Company, CanonicalJob.company_id == Company.id)
                .where(CanonicalJob.status == "live")
                .order_by(CanonicalJob.first_seen_at.desc())
                .limit(350)
            )
        ).all()
        for r in _lrows:
            if compute_canonical_match_light(
                title=r[0], description_head=r[1] or "", location_raw=r[2], location_country=r[3],
                work_mode=r[4], min_exp_years=r[5], first_seen_at=r[6], company_name=r[7] or "",
                vec_sim=0.0, profile=profile, now=now,
                pre_bucket=_pb, pre_role_tokens=_prt, pre_skills=_ps, pre_eff_locs=_plocs,
            ).passes_best_match_gate:
                matched_jobs_count += 1
    fresh_jobs_count = int(
        (
            await db.execute(
                select(func.count(CanonicalJob.id)).where(
                    CanonicalJob.status == "live",
                    CanonicalJob.first_seen_at >= now - timedelta(hours=2),
                )
            )
        ).scalar_one()
        or 0
    )

    discovery_task_id: str | None = None
    if payload.complete_onboarding or payload.target_roles is not None or payload.target_locations is not None:
        try:
            from app.workers.tasks import enqueue_ai_task, set_ai_task_state

            discovery_task_id = str(uuid4())
            await set_ai_task_state(
                discovery_task_id,
                {"task_id": discovery_task_id, "user_id": str(user.id), "status": "queued", "stage": "Searching live job boards...", "started_at": time.time()},
            )
            await set_user_discovery_status(
                user.id,
                {"task_id": discovery_task_id, "status": "queued", "stage": "Searching live job boards..."},
            )
            await enqueue_ai_task("task_discover_for_user", discovery_task_id, str(user.id), False)
        except Exception:
            discovery_task_id = None

    return {
        "profile": ProfileOut.model_validate(profile).model_dump(mode="json"),
        "onboarding_completed": profile.onboarding_completed_at is not None,
        "readiness_score": readiness_score,
        "readiness_items": readiness_items,
        "watchlist_company_ids": [str(cid) for cid in watchlist_ids],
        "matched_jobs_count": matched_jobs_count,
        "fresh_jobs_count": fresh_jobs_count,
        "discovery_task_id": discovery_task_id,
    }


@router.patch("/employer")
async def update_employer_onboarding(
    payload: EmployerOnboardingPatch,
    user: User = Depends(require_employer_or_admin),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    if user.role not in ("employer", "admin"):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Switch role to employer first")

    now = datetime.now(UTC)
    if payload.ats_board_url:
        try:
            validate_public_http_url(payload.ats_board_url)
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"ATS URL blocked: {exc}") from exc

    ep = (await db.execute(select(EmployerProfile).where(EmployerProfile.user_id == user.id))).scalar_one_or_none()
    comp: Company | None = await db.get(Company, ep.company_id) if ep else None

    if not ep:
        if not payload.company_name or not payload.domain:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="company_name and domain required")
        slug = re.sub(r"[^a-z0-9]+", "-", payload.company_name.strip().lower()).strip("-") or "company"
        comp = (await db.execute(select(Company).where(Company.slug == slug))).scalar_one_or_none()
        if not comp:
            comp = Company(slug=slug, name=payload.company_name.strip(), domain=payload.domain.strip().lower())
            db.add(comp)
            await db.flush()
        ep = EmployerProfile(
            user_id=user.id,
            company_id=comp.id,
            verified_domain=payload.domain.strip().lower(),
            sla_committed_days=payload.sla_committed_days or 14,
            default_stages_json=payload.default_stages_json or ["Applied", "Screen", "Technical", "Final", "Offer"],
        )
        db.add(ep)
    else:
        if payload.domain:
            ep.verified_domain = payload.domain.strip().lower()
            if comp:
                comp.domain = ep.verified_domain
        if payload.company_name and comp:
            comp.name = payload.company_name.strip()
        if payload.sla_committed_days is not None:
            ep.sla_committed_days = payload.sla_committed_days

    if payload.industry is not None:
        ep.industry = payload.industry.strip()
    if payload.team_size is not None:
        ep.team_size = payload.team_size.strip()
    if payload.hiring_locations is not None:
        ep.hiring_locations = payload.hiring_locations
    if payload.ats_board_url is not None:
        ep.ats_board_url = payload.ats_board_url.strip() or None
    if payload.default_stages_json is not None:
        ep.default_stages_json = payload.default_stages_json
    if payload.screening_defaults_json is not None:
        ep.screening_defaults_json = payload.screening_defaults_json

    if payload.complete_jit_module:
        jits = list(ep.completed_jit_modules or [])
        if payload.complete_jit_module not in jits:
            jits.append(payload.complete_jit_module)
        ep.completed_jit_modules = jits
        flag_modified(ep, "completed_jit_modules")

    if payload.complete_onboarding:
        ep.onboarding_completed_at = ep.onboarding_completed_at or now

    if comp:
        comp.is_verified_employer = True
        comp.on_time_sla_badge = ep.sla_committed_days <= 14

    preview_jobs_count = 0
    preview_provider = comp.ats_provider if comp else None
    if payload.preview_ats and ep.ats_board_url and comp:
        try:
            scan = await AtsBridgeClient().scan_company(
                name=comp.name,
                careers_url=ep.ats_board_url,
                provider=comp.ats_provider,
                board_token=comp.ats_board_token,
                limit=25,
            )
            preview_jobs_count = len(scan.get("jobs") or [])
            preview_provider = scan.get("provider") or preview_provider
            if preview_provider:
                comp.ats_provider = preview_provider
        except Exception:
            pass

    await db.commit()
    await db.refresh(ep)
    return {
        "configured": True,
        "company_id": str(ep.company_id),
        "company_name": comp.name if comp else "",
        "domain": ep.verified_domain,
        "industry": ep.industry,
        "team_size": ep.team_size,
        "ats_board_url": ep.ats_board_url,
        "sla_committed_days": ep.sla_committed_days,
        "on_time_sla_badge": comp.on_time_sla_badge if comp else False,
        "preview_jobs_count": preview_jobs_count,
        "preview_provider": preview_provider,
        "onboarding_completed": ep.onboarding_completed_at is not None,
        "completed_jit_modules": ep.completed_jit_modules or [],
    }
