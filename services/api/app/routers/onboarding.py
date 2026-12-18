"""Phase 11 Unified Progressive Onboarding, Resume Quick-Parse, Watchlist Sync & Readiness."""
from datetime import UTC, datetime, timedelta
import io
import re
from typing import Any, Literal
from uuid import UUID

from docx import Document as DocxDocument
from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, status
from pydantic import BaseModel, Field
from pypdf import PdfReader
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import flag_modified

from app.ai.calibration import extract_jd_skills
from app.ai.llm_router import generate_embedding
from app.ai.pipeline import _profile_to_text
from app.core.database import get_db
from app.core.ssrf import validate_public_http_url
from app.core.security import get_current_user, require_scopes, require_candidate_scopes, require_employer_or_admin
from app.ingestion.ats_bridge_client import AtsBridgeClient
from app.models.auth import User
from app.models.jobs import CanonicalJob, Company, CompanyWatchlist
from app.models.observability import EmployerProfile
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
            "label": "Core Profile & Domain",
            "completed": bool(profile.headline.strip() and (profile.skills_json or [])),
            "target_route": "/ops?tab=profile",
            "jit_module": None,
        },
        {
            "id": "target_compass",
            "label": "Target Roles & Compass",
            "completed": bool((profile.target_roles or []) and ((profile.work_modes or []) or (profile.target_locations or []))),
            "target_route": "/ops?tab=profile",
            "jit_module": None,
        },
        {
            "id": "dream_watchlist",
            "label": "Dream Company Watchlist",
            "completed": watchlist_count > 0,
            "target_route": "/ops?tab=crm",
            "jit_module": None,
        },
        {
            "id": "feed_comp",
            "label": "Compensation & Notice Floor",
            "completed": ("feed_comp" in completed_jits) or (profile.min_salary is not None),
            "target_route": "/feed",
            "jit_module": "feed_comp",
        },
        {
            "id": "studio_proof",
            "label": "Master Proof & STAR Bank",
            "completed": ("studio_proof" in completed_jits) or bool(profile.experiences_json) or stories_count > 0,
            "target_route": "/studio",
            "jit_module": "studio_proof",
        },
        {
            "id": "pipeline_sync",
            "label": "Deal-Breakers & Alerts",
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
    user: User = Depends(require_candidate_scopes("profile:write")),
) -> dict[str, Any]:
    filename = (file.filename or "").lower()
    raw = await file.read(MAX_RESUME_BYTES + 1)
    if len(raw) > MAX_RESUME_BYTES:
        raise HTTPException(status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, detail="Resume exceeds 5 MB limit")
    if not raw:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Empty file uploaded")

    extracted_text = ""
    if filename.endswith(".pdf") or raw.startswith(b"%PDF-"):
        if not raw.startswith(b"%PDF-"):
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid PDF magic header")
        try:
            reader = PdfReader(io.BytesIO(raw))
            extracted_text = "\n".join((p.extract_text() or "") for p in reader.pages[:12])
        except Exception as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Could not read PDF: {exc}") from exc
    elif filename.endswith(".docx"):
        if not raw.startswith(b"PK\x03\x04"):
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid DOCX container")
        try:
            doc = DocxDocument(io.BytesIO(raw))
            parts = [p.text.strip() for p in doc.paragraphs if p.text.strip()]
            for tbl in doc.tables:
                for row in tbl.rows:
                    row_txt = " | ".join(c.text.strip() for c in row.cells if c.text.strip())
                    if row_txt:
                        parts.append(row_txt)
            extracted_text = "\n".join(parts)
        except Exception as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Could not read DOCX: {exc}") from exc
    else:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Only PDF or DOCX files up to 5 MB are supported")

    if not extracted_text.strip():
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No selectable text found in uploaded document")

    return _extract_resume_draft(extracted_text, user.full_name, user.email)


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

    companies = (
        await db.execute(
            select(Company).order_by(Company.watchlist_count.desc(), Company.name.asc()).limit(24)
        )
    ).scalars().all()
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
        for c in companies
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

    live_jobs_count = int((await db.execute(select(func.count(CanonicalJob.id)).where(CanonicalJob.status == "live"))).scalar_one() or 0)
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
        "recommended_roles": DOMAIN_ROLE_SUGGESTIONS.get(profile.domain, DOMAIN_ROLE_SUGGESTIONS["custom"]),
        "watchlist_company_ids": [str(cid) for cid in watchlist_ids],
        "live_jobs_count": live_jobs_count,
        "fresh_jobs_count": fresh_jobs_count,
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

    profile.profile_embedding = await generate_embedding(db, user.id, _profile_to_text(profile))
    await db.commit()
    await db.refresh(profile)

    watchlist_ids = (
        await db.execute(select(CompanyWatchlist.company_id).where(CompanyWatchlist.user_id == user.id))
    ).scalars().all()
    stories_count = int(
        (await db.execute(select(func.count(StarStory.id)).where(StarStory.user_id == user.id))).scalar_one() or 0
    )
    readiness_score, readiness_items = _compute_candidate_readiness(profile, len(watchlist_ids), stories_count)

    matched_jobs_count = int((await db.execute(select(func.count(CanonicalJob.id)).where(CanonicalJob.status == "live"))).scalar_one() or 0)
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
        "profile": ProfileOut.model_validate(profile).model_dump(mode="json"),
        "onboarding_completed": profile.onboarding_completed_at is not None,
        "readiness_score": readiness_score,
        "readiness_items": readiness_items,
        "watchlist_company_ids": [str(cid) for cid in watchlist_ids],
        "matched_jobs_count": matched_jobs_count,
        "fresh_jobs_count": fresh_jobs_count,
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
