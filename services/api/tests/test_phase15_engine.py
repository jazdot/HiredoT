"""Phase 15 Gate A tests: layout-aware PDF parsing, LLM guardrails, discovery regions, and match ranking."""
from datetime import UTC, datetime, timedelta
import json
from types import SimpleNamespace
import zlib

import pytest
from httpx import AsyncClient

from app.ingestion.discovery import resolve_region_and_boards, run_demand_discovery
from app.ingestion.domain_ats_registry import get_curated_companies_for_domain
from app.ingestion.resume_parser import (
    extract_resume_deterministic,
    extract_text_layout_aware,
    parse_resume_with_llm,
    sanitize_headline_candidate,
)
from app.models.jobs import CanonicalJob
from app.models.profile import CandidateProfile
from app.routers.jobs import compute_job_match_pct


def make_two_column_automotive_pdf() -> bytes:
    """Create a realistic 2-column PDF with phone & city right at top."""
    ops = [
        "BT /F1 14 Tf 40 760 Td (Priya Nair) Tj ET",
        "BT /F1 10 Tf 40 742 Td (+91 9995746866 | priya.nair@auto-eng.in | Bengaluru, India) Tj ET",
        "BT /F1 11 Tf 40 722 Td (Automotive Infotainment Validation Engineer) Tj ET",
        # Left column (x=40..240)
        "BT /F1 10 Tf 40 690 Td (SKILLS) Tj ET",
        "BT /F1 9 Tf 40 674 Td (C++, Python, CAN, CANoe) Tj ET",
        "BT /F1 9 Tf 40 660 Td (CAPL, Automotive Ethernet) Tj ET",
        "BT /F1 9 Tf 40 646 Td (Android Auto, CarPlay, AAOS) Tj ET",
        "BT /F1 9 Tf 40 632 Td (ADB, HIL Testing, AUTOSAR) Tj ET",
        "BT /F1 10 Tf 40 604 Td (EDUCATION) Tj ET",
        "BT /F1 9 Tf 40 588 Td (B.Tech ECE, NIT Surathkal) Tj ET",
        # Right column (x=310..560) — clear 70pt vertical gutter!
        "BT /F1 10 Tf 310 690 Td (EXPERIENCE) Tj ET",
        "BT /F1 9 Tf 310 674 Td (Automotive Validation Engineer | Bosch Global) Tj ET",
        "BT /F1 9 Tf 310 660 Td (2021 - Present) Tj ET",
        "BT /F1 9 Tf 310 646 Td (- Validated Android Auto and CarPlay IVI suites.) Tj ET",
        "BT /F1 9 Tf 310 632 Td (- Automated CANoe CAPL regression scripts in Python.) Tj ET",
    ]
    stream = "\n".join(ops).encode("latin1")
    comp = zlib.compress(stream)
    objs = [
        b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
        b"2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
        b"3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n",
        f"4 0 obj\n<< /Length {len(comp)} /Filter /FlateDecode >>\nstream\n".encode("latin1") + comp + b"\nendstream\nendobj\n",
        b"5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
    ]
    out = [b"%PDF-1.4\n"]
    offsets = [0]
    off = len(out[0])
    for obj in objs:
        offsets.append(off)
        out.append(obj)
        off += len(obj)
    xref = [f"xref\n0 {len(offsets)}\n0000000000 65535 f \n".encode("latin1")]
    for o in offsets[1:]:
        xref.append(f"{o:010d} 00000 n \n".encode("latin1"))
    trailer = f"trailer\n<< /Size {len(offsets)} /Root 1 0 R >>\nstartxref\n{off}\n%%EOF\n".encode("latin1")
    return b"".join(out + xref + [trailer])


def test_layout_aware_two_column_pdf_and_headline_guard():
    pdf_bytes = make_two_column_automotive_pdf()
    text = extract_text_layout_aware(pdf_bytes, "priya.pdf")
    assert "CANoe" in text
    assert "Bosch" in text

    draft = extract_resume_deterministic(text, "Priya", "priya@auto-eng.in")
    assert "9995746866" not in draft["headline"]
    assert "Bengaluru, India" != draft["headline"]
    assert "automotive" in draft["domain"].lower()
    assert len(draft["skills"]) >= 5
    assert "Bengaluru" in draft["preferred_locations"]
    assert len(draft["experiences"]) >= 1

    # Hard guard rejects phone, email, URL, or city-only strings even if returned by LLM
    assert sanitize_headline_candidate("+91 9995746866", "Fallback Role") == "Fallback Role"
    assert sanitize_headline_candidate("Bengaluru, India", "Fallback Role") == "Fallback Role"
    assert sanitize_headline_candidate("https://linkedin.com/in/foo", "Fallback Role") == "Fallback Role"
    assert sanitize_headline_candidate("foo@bar.com", "Fallback Role") == "Fallback Role"


def test_region_board_selection_and_domain_registry():
    assert resolve_region_and_boards(["Bengaluru"]) == ("IN", ["naukri", "indeed", "linkedin"], "India")
    assert resolve_region_and_boards(["Dubai, UAE"]) == ("MENA", ["bayt", "indeed", "linkedin"], "UAE")
    assert resolve_region_and_boards(["San Francisco"]) == ("US", ["indeed", "linkedin", "glassdoor"], "USA")

    auto_cos = [c["name"] for c in get_curated_companies_for_domain("Automotive & Embedded", ["Automotive Validation"], ["CANoe"])]
    assert any("Bosch" in n or "Rivian" in n for n in auto_cos)
    des_cos = [c["name"] for c in get_curated_companies_for_domain("Product & Design", ["UI/UX Designer"], ["Figma"])]
    assert any("Figma" in n or "Canva" in n for n in des_cos)


def test_personalized_match_pct_ranks_automotive_bengaluru_above_unrelated_us():
    now = datetime.now(UTC)
    prof = CandidateProfile(
        headline="Automotive Infotainment Validation Engineer",
        target_roles=["Automotive Validation Engineer", "Infotainment Validation Engineer"],
        target_locations=["Bengaluru"],
        work_modes=["hybrid", "onsite"],
        skills_json=["Python", "C++", "CAN", "CANoe", "CAPL", "Android Auto", "CarPlay"],
        profile_embedding=[1.0] + [0.0] * 767,
    )
    auto_job = CanonicalJob(
        title="Senior Automotive Infotainment Validation Engineer",
        description_raw="Validate Android Auto, CarPlay, CAN, CANoe, CAPL scripts in Python and C++.",
        location_raw="Bengaluru, India",
        location_country="India",
        work_mode="hybrid",
        first_seen_at=now - timedelta(hours=4),
        embedding=[0.95] + [0.0] * 767,
    )
    unrelated_us = CanonicalJob(
        title="Facilities Maintenance Manager",
        description_raw="HVAC repair and warehouse supervision in Newark.",
        location_raw="Newark, New Jersey, USA",
        location_country="USA",
        work_mode="onsite",
        first_seen_at=now - timedelta(days=10),
        embedding=[0.05] + [0.0] * 767,
    )
    _, pct_auto = compute_job_match_pct(auto_job, prof, now)
    _, pct_us = compute_job_match_pct(unrelated_us, prof, now)
    assert pct_auto >= pct_us + 20, f"Expected >=20pt gap, got auto={pct_auto}, us={pct_us}"
    assert pct_auto >= 75


@pytest.mark.asyncio
async def test_onboarding_state_scoped_metrics_and_llm_parse_guard(client: AsyncClient):
    reg = await client.post(
        "/api/v1/auth/register",
        json={"email": "p15-test@example.com", "password": "Password123!", "full_name": "Priya Nair", "role": "candidate"},
    )
    assert reg.status_code == 201
    tok = reg.json()["access_token"]
    hdr = {"Authorization": f"Bearer {tok}"}

    # ATS parse health must be null before generating a resume (never fake 100%)
    st = await client.get("/api/v1/onboarding/state", headers=hdr)
    assert st.status_code == 200
    body = st.json()
    assert body["avg_ats_parse_score"] is None
    assert body["active_applications_count"] == 0
    assert body["watchlist_company_ids"] == []

    # Verify sync parse-resume endpoint rejects phone headline cleanly
    pdf_bytes = make_two_column_automotive_pdf()
    up = await client.post(
        "/api/v1/onboarding/parse-resume",
        headers=hdr,
        files={"file": ("priya.pdf", pdf_bytes, "application/pdf")},
    )
    assert up.status_code == 200
    pd = up.json()
    assert "9995746866" not in pd["headline"]
    assert len(pd["skills"]) >= 5

    # Verify mocked adversarial LLM returning phone number as headline is sanitized away
    from app.core.database import get_session_factory
    from app.models.auth import User
    from sqlalchemy import select

    async def fake_llm(**kwargs):
        bad_payload = json.dumps({
            "full_name": "Priya Nair",
            "headline": "+91 9995746866",
            "summary": "Automotive infotainment validation engineer with 4 years experience.",
            "years_experience": 4,
            "seniority_band": "senior",
            "domain": "Automotive & Embedded",
            "core_skills": ["C++", "Python", "CANoe", "CAPL", "Android Auto", "CarPlay"],
            "target_roles": ["Automotive Infotainment Validation Engineer", "HIL Test Engineer"],
            "preferred_locations": ["Bengaluru", "India"],
            "experiences": [{"company": "Bosch Global", "title": "Validation Engineer", "start_date": "2021", "end_date": "Present", "location": "Bengaluru", "bullets": ["Validated AAOS."]}],
            "education": [],
            "projects": [],
            "certifications": [],
            "contact_links": {"phone": "+91 9995746866", "city": "Bengaluru", "linkedin_url": "", "github_url": "", "portfolio_url": ""},
        })
        return SimpleNamespace(
            choices=[SimpleNamespace(message=SimpleNamespace(content=bad_payload))],
            usage=SimpleNamespace(prompt_tokens=200, completion_tokens=150),
        )

    async with get_session_factory()() as db:
        user = (await db.execute(select(User).where(User.email == "p15-test@example.com"))).scalar_one()
        res = await parse_resume_with_llm(db, user=user, raw_text=extract_text_layout_aware(pdf_bytes, "priya.pdf"), completion_fn=fake_llm)
        assert "9995746866" not in res["headline"]
        assert res["domain"] == "Automotive & Embedded"
        assert len(res["skills"]) >= 6
        assert res["experiences"][0]["company"] == "Bosch Global"
