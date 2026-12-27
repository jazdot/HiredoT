"""Phase 18 regression tests: resume parser accuracy, replace overwrite, geo US-remote/onsite gate, fast jobs feed & JIT INR persistence."""
from __future__ import annotations

from datetime import UTC, datetime
from types import SimpleNamespace
from uuid import uuid4
import zlib

from httpx import AsyncClient
import pytest

from app.ai.geo import locations_compatible
from app.ai.matching import compute_canonical_match, compute_canonical_match_light
from app.ingestion.resume_parser import (
    extract_pdf_links,
    extract_resume_deterministic,
)
from app.ingestion.resume_vault import apply_parsed_resume_to_profile
from app.models.profile import CandidateProfile


def _make_pdf_with_link(lines: list[str], uri: str) -> bytes:
    """Create a valid PDF 1.4 with selectable text AND a clickable /Link /URI annotation."""
    ops = []
    y = 750
    for ln in lines:
        esc = ln.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
        ops.append(f"BT /F1 10 Tf 40 {y} Td ({esc}) Tj ET")
        y -= 14
    comp = zlib.compress("\n".join(ops).encode("latin1"))
    objs = [
        b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
        b"2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
        b"3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> /Annots [6 0 R] >>\nendobj\n",
        f"4 0 obj\n<< /Length {len(comp)} /Filter /FlateDecode >>\nstream\n".encode() + comp + b"\nendstream\nendobj\n",
        b"5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
        f"6 0 obj\n<< /Type /Annot /Subtype /Link /Rect [40 700 260 720] /Border [0 0 0] /A << /S /URI /URI ({uri}) >> >>\nendobj\n".encode(),
    ]
    out = [b"%PDF-1.4\n"]
    offs = [0]
    off = len(out[0])
    for o in objs:
        offs.append(off)
        out.append(o)
        off += len(o)
    xref = [f"xref\n0 {len(offs)}\n0000000000 65535 f \n".encode()]
    for x in offs[1:]:
        xref.append(f"{x:010d} 00000 n \n".encode())
    out.extend(xref)
    out.append(f"trailer\n<< /Size {len(offs)} /Root 1 0 R >>\nstartxref\n{off}\n%%EOF\n".encode())
    return b"".join(out)


def test_resume_parser_tata_elxsi_projects_edu_links_and_years() -> None:
    raw_text = """MUHAMMED RISWAN M. P.
+91 92070 30710 Bengaluru, India
riswanmp6@gmail.com linkedin.com/in/muhammedriswanmp github.com/jazdot
SUMMARY
Software, Cloud, and Automation Engineer (nearly 2 years experience) building end-to-end automation pipelines in Python, React, and FastAPI.
SKILLS
Programming & Web Python, JavaScript, React, FastAPI, Bash, REST APIs, Git
Automation & IaC Terraform, Ansible, IBM Concert Workflows, GitHub Actions
Cloud & Systems AWS, Docker, Kubernetes, Linux (Ubuntu/RHEL), OpenStack, KVM
WORK EXPERIENCE
Tata Elxsi Bengaluru, India
Senior Engineer (Cloud & DevOps) June 2025 – Present
Student Intern Jan 2025 – June 2025
• Infrastructure Automation: Built provisioning pipelines with Python, Terraform, and Ansible, cutting errors by 40%.
• Internal Tooling: Developed a React-based NMS and telemetry UI with RBAC-gated SSH diagnostics.
RESEARCH & PROJECTS
• Automated Lab State Registry (FastAPI & Smart Contracts): Built a FastAPI service integrated with Ethereum/Hardhat.
• Autonomous UAV Swarm Framework (ICFOSS Research): Engineered multi-drone controls with ROS 2, Gazebo, and PX4.
• Scopus-Indexed Publication (2026): Published Scalable Mesh Framework in GRENZE Int. Journal.
CERTIFICATIONS
AWS Certified Machine Learning Engineer – Associate
EDUCATION
M.Tech in Robotics and Automation, College of Engineering Trivandrum 2023 – 2025
B.Tech in Electronics and Communication, Government College of Engineering Kannur 2018 – 2022
"""
    parsed = extract_resume_deterministic(
        raw_text,
        "Muhammed Riswan",
        "riswanmp6@gmail.com",
        pdf_links=["https://linkedin.com/in/muhammedriswanmp", "http://github.com/jazdot"],
    )
    assert parsed["headline"] == "Senior Engineer (Cloud & DevOps)"
    assert parsed["domain"] == "Cloud & DevOps"
    assert parsed["years_experience"] == 2
    assert parsed["seniority_band"] == "mid"
    assert parsed["preferred_locations"] == ["Bengaluru", "India"]

    exps = parsed["experiences"]
    assert len(exps) == 2
    assert exps[0]["company"] == "Tata Elxsi"
    assert exps[0]["title"] == "Senior Engineer (Cloud & DevOps)"
    assert "June 2025" not in exps[0]["title"]
    assert len(exps[0]["bullets"]) == 2
    assert exps[1]["company"] == "Tata Elxsi"
    assert exps[1]["title"] == "Student Intern"

    assert len(parsed["projects"]) == 3
    assert parsed["projects"][2].get("tech_stack") in (None, "")
    assert len(parsed["education"]) == 2
    assert parsed["education"][0]["dates"] == "2023 – 2025"

    cl = parsed["contact_links"]
    assert cl["phone"] == "+91 92070 30710"
    assert cl["linkedin_url"] == "https://linkedin.com/in/muhammedriswanmp"
    assert cl["github_url"] == "https://github.com/jazdot"
    assert all("Programming & Web" not in s for s in parsed["skills"])


def test_extract_pdf_links_reads_annot_uris() -> None:
    pdf_bytes = _make_pdf_with_link(["Ada Lovelace", "Cloud Engineer"], "http://github.com/ada-cloud")
    links = extract_pdf_links(pdf_bytes, "ada.pdf")
    assert "https://github.com/ada-cloud" in links


def test_resume_vault_replace_overwrite_and_jit_autocomplete() -> None:
    user = SimpleNamespace(full_name="Test User", email="t@example.com")
    prof = CandidateProfile(
        user_id=uuid4(),
        headline="Automotive Validation Engineer",
        summary="Old summary",
        years_experience=6,
        domain="Automotive & Embedded",
        seniority_band="senior",
        skills_json=["CANoe"],
        experiences_json=[{"company": "OldCorp", "title": "Tester", "dates": "2020-2025", "bullets": []}],
        projects_json=[{"name": "Old Project", "description": "Stale"}],
        education_json=[],
        certifications_json=[],
        target_roles=["Automotive Validation Engineer"],
        target_locations=["Remote", "US"],
        work_modes=["remote"],
        contact_links_json={},
        contact_json={},
        completed_jit_modules=[],
        discovery_plan_json={"cached": True},
    )
    parsed = {
        "full_name": "Test User",
        "headline": "Senior Engineer (Cloud & DevOps)",
        "summary": "Cloud automation engineer.",
        "years_experience": 2,
        "domain": "Cloud & DevOps",
        "seniority_band": "mid",
        "skills": ["Python", "Kubernetes", "AWS"],
        "experiences": [{"company": "Tata Elxsi", "title": "Senior Engineer (Cloud & DevOps)", "dates": "2025 – Present", "bullets": ["Built pipelines"]}],
        "projects": [{"name": "Lab Registry", "description": "FastAPI service"}],
        "education": [{"degree": "M.Tech", "institution": "CET", "dates": "2023 – 2025"}],
        "certifications": ["AWS AI Practitioner"],
        "target_roles": ["Cloud Platform Engineer", "DevOps Engineer"],
        "preferred_locations": ["Bengaluru", "India"],
        "contact_links": {"phone": "+91 92070 30710", "city": "Bengaluru", "linkedin_url": "linkedin.com/in/test", "github_url": "github.com/test"},
        "raw_chars": 2000,
    }
    counts = apply_parsed_resume_to_profile(prof, parsed, user, replace_profile=True, sync_location=True)
    assert counts["experiences_count"] == 1
    assert counts["projects_count"] == 1
    assert prof.headline == "Senior Engineer (Cloud & DevOps)"
    assert prof.domain == "Cloud & DevOps"
    assert prof.years_experience == 2
    assert prof.target_locations == ["Bengaluru", "India", "Remote"]
    assert prof.contact_links_json["linkedin_url"] == "https://linkedin.com/in/test"
    assert "studio_proof" in prof.completed_jit_modules
    assert prof.discovery_plan_json is None


def test_geo_blocks_us_remote_and_foreign_onsite_for_india_user() -> None:
    locs = ["Bengaluru", "India", "Remote"]
    modes = ["remote"]
    assert locations_compatible(locs, "Remote, USA", "USA", "remote", user_work_modes=modes)[0] == "mismatch"
    assert locations_compatible(locs, "Remote (US)", "USA", "remote", user_work_modes=modes)[0] == "mismatch"
    assert locations_compatible(locs, "Seattle, WA, USA", "USA", "onsite", user_work_modes=modes)[0] == "mismatch"
    assert locations_compatible(locs, "Denver, CO, USA", "USA", "onsite", user_work_modes=modes)[0] == "mismatch"
    assert locations_compatible(locs, "Las Vegas, NV, USA", "USA", "onsite", user_work_modes=modes)[0] == "mismatch"
    assert locations_compatible(locs, "Global Remote", "", "remote", user_work_modes=modes)[0] == "remote"
    assert locations_compatible(locs, "KA, India", "India", "hybrid", user_work_modes=["remote", "hybrid"])[0] in ("exact_city", "same_region")
    assert locations_compatible(locs, "Hyderabad, India", "India", "remote", user_work_modes=modes)[0] == "same_country"

    prof = SimpleNamespace(
        domain="Cloud & DevOps",
        headline="Cloud DevOps Engineer",
        target_roles=["DevOps Engineer", "Cloud Engineer"],
        skills_json=["Kubernetes", "AWS", "Terraform", "Python"],
        target_locations=locs,
        work_modes=modes,
        years_experience=2,
        profile_embedding=None,
    )
    bad_cm = compute_canonical_match_light(
        title="Senior Cloud Engineer",
        description_head="AWS Kubernetes Terraform Python",
        location_raw="Remote, USA",
        location_country="USA",
        work_mode="remote",
        min_exp_years=2,
        first_seen_at=datetime.now(UTC),
        company_name="Mirantis",
        vec_sim=0.85,
        profile=prof,
    )
    assert not bad_cm.passes_best_match_gate
    assert bad_cm.geo_status == "mismatch"

    good_cm = compute_canonical_match_light(
        title="Cloud DevOps Engineer",
        description_head="AWS Kubernetes Terraform Python",
        location_raw="Bengaluru, India",
        location_country="India",
        work_mode="remote",
        min_exp_years=2,
        first_seen_at=datetime.now(UTC),
        company_name="Razorpay",
        vec_sim=0.82,
        profile=prof,
    )
    assert good_cm.passes_best_match_gate
    assert good_cm.match_pct >= 65


@pytest.mark.asyncio
async def test_phase18_jit_inr_only_persistence_and_resume_replace_api(
    client: AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    email = f"p18-{uuid4().hex[:8]}@example.com"
    r_reg = await client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": "StrongPassword123!", "full_name": "Phase18 User", "role": "candidate"},
    )
    assert r_reg.status_code == 201, r_reg.text

    # Save INR-only + null min_salary in feed_comp JIT sheet
    r_jit = await client.patch(
        "/api/v1/onboarding/candidate",
        json={"salary_currency": "INR", "min_salary": None, "complete_jit_module": "feed_comp"},
    )
    assert r_jit.status_code == 200, r_jit.text
    assert r_jit.json()["profile"]["salary_currency"] == "INR"
    assert "feed_comp" in r_jit.json()["profile"]["completed_jit_modules"]

    r_state = await client.get("/api/v1/onboarding/state")
    assert r_state.status_code == 200
    assert "feed_comp" in r_state.json()["completed_jit_modules"]
    assert r_state.json()["profile"]["salary_currency"] == "INR"
