"""Phase 17 Persistent Resume Vault: safe disk storage, inline view/download & auto-commit merge."""
from __future__ import annotations

from datetime import UTC, datetime
from pathlib import Path
import re
from typing import Any
from uuid import uuid4

from sqlalchemy.orm.attributes import flag_modified

from app.core.config import get_settings
from app.models.auth import User
from app.models.profile import CandidateProfile

_SAFE_NAME_RE = re.compile(r"[^A-Za-z0-9._\-]+")


def sanitize_filename(filename: str) -> str:
    base = Path(filename or "resume.pdf").name
    cleaned = _SAFE_NAME_RE.sub("_", base).strip("._")
    if not cleaned:
        return "resume.pdf"
    return cleaned[:180]


def infer_resume_mime(filename: str, content_type: str | None = None) -> str:
    lower = (filename or "").lower()
    if lower.endswith(".docx"):
        return "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    if lower.endswith(".pdf"):
        return "application/pdf"
    if content_type and content_type in (
        "application/pdf",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ):
        return content_type
    return "application/octet-stream"


def save_uploaded_resume_file(
    profile: CandidateProfile,
    *,
    raw_bytes: bytes,
    original_filename: str,
    content_type: str | None,
    extracted_text: str,
) -> dict[str, Any]:
    """Persist validated resume bytes under /app/storage/resumes/{user_id}/uploaded/ (replacing previous file)."""
    storage_root = Path(get_settings().pdf_storage_dir).resolve()
    user_dir = storage_root / str(profile.user_id) / "uploaded"
    user_dir.mkdir(parents=True, exist_ok=True)

    lower = (original_filename or "").lower()
    ext = ".docx" if lower.endswith(".docx") else ".pdf"
    safe_name = sanitize_filename(original_filename or f"resume{ext}")
    if not safe_name.lower().endswith(ext):
        safe_name = f"{safe_name}{ext}"

    # Remove old uploaded file cleanly to prevent orphan buildup
    old_path = profile.uploaded_resume_path
    if old_path:
        try:
            old_p = Path(old_path).resolve()
            if str(old_p).startswith(str(storage_root)) and old_p.exists():
                old_p.unlink()
        except Exception:
            pass

    target = user_dir / f"{uuid4().hex}{ext}"
    target.write_bytes(raw_bytes)

    now = datetime.now(UTC)
    mime = infer_resume_mime(safe_name, content_type)
    profile.uploaded_resume_filename = safe_name
    profile.uploaded_resume_path = str(target)
    profile.uploaded_resume_mime = mime
    profile.uploaded_resume_size_bytes = len(raw_bytes)
    profile.uploaded_resume_uploaded_at = now
    profile.uploaded_resume_text = (extracted_text or "")[:30000]
    profile.discovery_plan_json = None  # Invalidate cached discovery plan on new resume!

    return {
        "has_file": True,
        "filename": safe_name,
        "mime": mime,
        "size_bytes": len(raw_bytes),
        "uploaded_at": now.isoformat(),
    }


def delete_uploaded_resume_file(profile: CandidateProfile) -> None:
    storage_root = Path(get_settings().pdf_storage_dir).resolve()
    old_path = profile.uploaded_resume_path
    if old_path:
        try:
            old_p = Path(old_path).resolve()
            if str(old_p).startswith(str(storage_root)) and old_p.exists():
                old_p.unlink()
        except Exception:
            pass
    profile.uploaded_resume_filename = None
    profile.uploaded_resume_path = None
    profile.uploaded_resume_mime = None
    profile.uploaded_resume_size_bytes = None
    profile.uploaded_resume_uploaded_at = None
    profile.uploaded_resume_text = None
    profile.discovery_plan_json = None


def apply_parsed_resume_to_profile(
    profile: CandidateProfile,
    parsed: dict[str, Any],
    user: User,
    *,
    replace_profile: bool = True,
    sync_location: bool = True,
) -> dict[str, int]:
    """Apply parsed resume fields to CandidateProfile; full overwrite on replace_profile=True & country sync on sync_location=True."""
    headline = str(parsed.get("headline") or "").strip()
    if headline:
        profile.headline = headline[:300]

    summary = str(parsed.get("summary") or "").strip()
    if summary:
        profile.summary = summary[:4000]

    if parsed.get("years_experience") is not None:
        try:
            yrs = int(parsed["years_experience"])
            if 0 <= yrs <= 60:
                profile.years_experience = yrs
        except (TypeError, ValueError):
            pass

    domain = str(parsed.get("domain") or "").strip()
    if domain:
        profile.domain = domain[:64]

    seniority = str(parsed.get("seniority_band") or "").strip()
    if seniority in ("junior", "mid", "senior", "staff_principal", "lead_exec"):
        profile.seniority_band = seniority

    skills = [str(s).strip() for s in (parsed.get("skills") or []) if str(s).strip()]
    if skills:
        profile.skills_json = skills[:30]
        flag_modified(profile, "skills_json")

    experiences = [e for e in (parsed.get("experiences") or []) if isinstance(e, dict) and (e.get("company") or e.get("title"))]
    if experiences:
        profile.experiences_json = experiences[:12]
        flag_modified(profile, "experiences_json")

    projects = [p for p in (parsed.get("projects") or []) if isinstance(p, dict) and p.get("name")]
    if projects:
        profile.projects_json = projects[:10]
        flag_modified(profile, "projects_json")
    elif replace_profile and int(parsed.get("raw_chars") or 0) >= 200 and "projects" in parsed:
        profile.projects_json = []
        flag_modified(profile, "projects_json")

    education = [ed for ed in (parsed.get("education") or []) if isinstance(ed, dict) and (ed.get("institution") or ed.get("degree"))]
    if education:
        profile.education_json = education[:8]
        flag_modified(profile, "education_json")

    certs = [str(c).strip() for c in (parsed.get("certifications") or []) if str(c).strip()]
    if certs:
        profile.certifications_json = certs[:15]
        flag_modified(profile, "certifications_json")

    roles = [str(r).strip() for r in (parsed.get("target_roles") or []) if str(r).strip()]
    if roles:
        profile.target_roles = roles[:8]

    pref_locs = [str(l).strip() for l in (parsed.get("preferred_locations") or []) if str(l).strip()]
    clinks_in = parsed.get("contact_links") or {}
    if not pref_locs and clinks_in.get("city"):
        pref_locs = [str(clinks_in["city"]).strip()]
    if pref_locs:
        if sync_location or not (profile.target_locations or []):
            next_locs: list[str] = []
            seen_l: set[str] = set()
            for loc_item in pref_locs:
                if loc_item.lower() not in seen_l:
                    seen_l.add(loc_item.lower())
                    next_locs.append(loc_item)
            wants_remote = not (profile.work_modes or []) or any(str(w).lower() == "remote" for w in (profile.work_modes or []))
            if wants_remote and "remote" not in seen_l:
                next_locs.append("Remote")
            profile.target_locations = next_locs[:6]
            flag_modified(profile, "target_locations")

    if isinstance(clinks_in, dict) and any(str(v or "").strip() for v in clinks_in.values()):
        from app.ingestion.resume_parser import _normalize_profile_url

        merged_links = dict(profile.contact_links_json or {})
        for k in ("phone", "city", "linkedin_url", "github_url", "portfolio_url"):
            val = str(clinks_in.get(k) or "").strip()
            if val:
                if k in ("linkedin_url", "github_url", "portfolio_url"):
                    val = _normalize_profile_url(val)
                merged_links[k] = val
        profile.contact_links_json = merged_links
        flag_modified(profile, "contact_links_json")

        # Auto-mark studio_proof JIT complete when phone + >=1 profile link are extracted from resume
        if merged_links.get("phone") and any(merged_links.get(lk) for lk in ("linkedin_url", "github_url", "portfolio_url")):
            jits = list(profile.completed_jit_modules or [])
            if "studio_proof" not in jits:
                jits.append("studio_proof")
                profile.completed_jit_modules = jits
                flag_modified(profile, "completed_jit_modules")

        cjson = dict(profile.contact_json or {"full_name": user.full_name, "email": user.email})
        cjson.setdefault("full_name", str(parsed.get("full_name") or user.full_name))
        cjson.setdefault("email", user.email)
        if merged_links.get("phone"):
            cjson["phone"] = merged_links["phone"]
        if merged_links.get("city"):
            cjson["location"] = merged_links["city"]
        urls = [merged_links[k] for k in ("linkedin_url", "github_url", "portfolio_url") if merged_links.get(k)]
        if urls:
            cjson["links"] = urls
        profile.contact_json = cjson
        flag_modified(profile, "contact_json")

    profile.discovery_plan_json = None
    return {
        "experiences_count": len(experiences),
        "skills_count": len(skills),
        "projects_count": len(projects),
    }
