"""Phase 17 tests: Resume Vault disk persistence, apply-intents feedback loop, true job pagination & geo US-onsite guard."""
from __future__ import annotations

from datetime import UTC, datetime
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4

from httpx import AsyncClient
import pytest
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject
import io

from app.ai.geo import locations_compatible
from app.ai.matching import compute_canonical_match
from app.ai.sse_eval import _humanize_eval_text


def _make_pdf_bytes(lines: list[str]) -> bytes:
    """Create a valid selectable-text PDF using zlib + raw PDF 1.4 objects."""
    import zlib
    ops = []
    y = 750
    for ln in lines:
        esc = ln.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
        ops.append(f"BT /F1 10 Tf 40 {y} Td ({esc}) Tj ET")
        y -= 15
    comp = zlib.compress("\n".join(ops).encode("latin1"))
    objs = [
        b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
        b"2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
        b"3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n",
        f"4 0 obj\n<< /Length {len(comp)} /Filter /FlateDecode >>\nstream\n".encode() + comp + b"\nendstream\nendobj\n",
        b"5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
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
    tr = f"trailer\n<< /Size {len(offs)} /Root 1 0 R >>\nstartxref\n{off}\n%%EOF\n".encode()
    return b"".join(out + xref + [tr])


async def _register_candidate(client: AsyncClient) -> str:
    email = f"p17-{uuid4().hex[:8]}@example.com"
    r = await client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": "Password123!", "full_name": "Phase17 Tester", "role": "candidate"},
    )
    assert r.status_code == 201, r.text
    return r.json()["access_token"]


def test_geo_blocks_us_onsite_even_with_noisy_india_country():
    for raw in ("Boston, MA", "Austin, TX", "New York, NY", "Cambridge, MA"):
        st, _, _ = locations_compatible(["Bengaluru"], raw, "India", "onsite")
        assert st == "mismatch", f"Expected mismatch for {raw} with noisy India country, got {st}"
        st_empty, _, _ = locations_compatible([], raw, "India", "onsite")
        assert st_empty != "same_country", f"Empty user locations must never return same_country for {raw}"

    profile = SimpleNamespace(
        domain="cloud_devops",
        headline="Senior DevOps Engineer",
        target_roles=["DevOps Engineer", "Platform Engineer"],
        target_locations=[],
        contact_links_json={"city": "Bengaluru, India"},
        contact_json={},
        discovery_plan_json=None,
        work_modes=["hybrid", "onsite"],
        years_experience=5,
        skills_json=["Kubernetes", "AWS", "Terraform", "Docker", "Linux"],
        profile_embedding=None,
    )
    boston_job = SimpleNamespace(
        id=uuid4(),
        title="Senior DevOps Engineer",
        description_raw="Kubernetes, AWS, Terraform, Docker, Linux.",
        location_raw="Boston, MA",
        location_country="India",
        work_mode="onsite",
        min_exp_years=4,
        first_seen_at=datetime.now(UTC),
        embedding=None,
        company=SimpleNamespace(name="US Corp"),
    )
    cm = compute_canonical_match(boston_job, profile, company_name="US Corp")
    assert cm.geo_status == "mismatch"
    assert cm.passes_best_match_gate is False

    # Raw variable names humanized cleanly
    assert "years of experience" in _humanize_eval_text("No years_experience").lower()
    assert "project or metric" in _humanize_eval_text("No proof_points").lower()
    assert "your profile" in _humanize_eval_text("Missing in MasterProfile").lower()


async def test_resume_vault_upload_persist_replace_delete(client: AsyncClient) -> None:
    tok = await _register_candidate(client)
    hdr = {"Authorization": f"Bearer {tok}"}

    pdf1 = _make_pdf_bytes([
        "Aarav Menon",
        "Senior Cloud Platform Engineer",
        "Bengaluru, India | aarav@example.com | +91 9876543210",
        "SUMMARY",
        "5 years building Kubernetes, Terraform, AWS and 5G Core cloud platforms.",
        "SKILLS",
        "Kubernetes, Terraform, AWS, Docker, Python, Linux, Prometheus",
        "EXPERIENCE",
        "Senior DevOps Engineer | CloudGrid | 2021 - Present",
        "- Automated EKS cluster upgrades reducing deployment time by 40 percent.",
    ])
    r1 = await client.post(
        "/api/v1/profile/resume-file?async_mode=false&auto_apply=true",
        headers=hdr,
        files={"file": ("Aarav_Resume_v1.pdf", pdf1, "application/pdf")},
    )
    assert r1.status_code == 200, r1.text
    d1 = r1.json()
    assert d1["uploaded_resume"]["has_file"] is True
    assert d1["uploaded_resume"]["filename"] == "Aarav_Resume_v1.pdf"
    assert len(d1["profile"]["skills_json"]) >= 4

    # Inline PDF fetch succeeds
    f1 = await client.get("/api/v1/profile/resume-file", headers=hdr)
    assert f1.status_code == 200
    assert f1.headers["content-type"].startswith("application/pdf")
    assert f1.content.startswith(b"%PDF")

    # Replace resume updates metadata cleanly
    pdf2 = _make_pdf_bytes([
        "Aarav Menon",
        "Staff SRE Engineer",
        "Bengaluru, India",
        "SKILLS",
        "Kubernetes, Go, AWS, Terraform, Prometheus",
    ])
    r2 = await client.post(
        "/api/v1/profile/resume-file?async_mode=false&auto_apply=true",
        headers=hdr,
        files={"file": ("Aarav_Resume_v2.pdf", pdf2, "application/pdf")},
    )
    assert r2.status_code == 200, r2.text
    assert r2.json()["uploaded_resume"]["filename"] == "Aarav_Resume_v2.pdf"

    # Delete removes file cleanly
    d_del = await client.delete("/api/v1/profile/resume-file", headers=hdr)
    assert d_del.status_code == 204
    f_gone = await client.get("/api/v1/profile/resume-file", headers=hdr)
    assert f_gone.status_code == 404


async def test_apply_intent_loop_and_feedback(client: AsyncClient) -> None:
    tok = await _register_candidate(client)
    hdr = {"Authorization": f"Bearer {tok}"}

    cap = await client.post(
        "/api/v1/jobs/capture",
        headers=hdr,
        json={
            "title": "Senior Backend Engineer",
            "company_name": "Meridian Cloud",
            "source_url": f"https://boards.greenhouse.io/meridian/jobs/{uuid4().hex[:6]}",
            "source_type": "ats_direct",
            "description_raw": "Python, FastAPI, PostgreSQL, Redis microservices.",
            "work_mode": "remote",
        },
    )
    assert cap.status_code == 201, cap.text
    job_id = cap.json()["job"]["id"]

    # Record intent
    ri = await client.post("/api/v1/applications/apply-intent", headers=hdr, json={"canonical_job_id": job_id})
    assert ri.status_code == 201, ri.text
    intent_id = ri.json()["intent_id"]

    # Skip keeps it in pending-intents (shown in Applications card)
    rs = await client.post(
        f"/api/v1/applications/apply-intent/{intent_id}/resolve",
        headers=hdr,
        json={"action": "skip"},
    )
    assert rs.status_code == 200 and rs.json()["status"] == "prompt_skipped"
    pend = await client.get("/api/v1/applications/pending-intents", headers=hdr)
    assert pend.status_code == 200
    assert any(p["id"] == intent_id for p in pend.json())

    # Resolve applied creates Application(stage="applied") with notes/feedback
    ra = await client.post(
        f"/api/v1/applications/apply-intent/{intent_id}/resolve",
        headers=hdr,
        json={"action": "applied", "feedback": {"channel": "direct_ats", "fit_rating": 5, "notes": "Clean portal"}},
    )
    assert ra.status_code == 200 and ra.json()["stage"] == "applied"
    app_id = ra.json()["application_id"]

    # Disappears from pending-intents
    pend2 = await client.get("/api/v1/applications/pending-intents", headers=hdr)
    assert not any(p["id"] == intent_id for p in pend2.json())

    # Structured post-stage feedback
    fb = await client.patch(
        f"/api/v1/applications/{app_id}/feedback",
        headers=hdr,
        json={"feedback_tags": ["fast_reply"], "note": "Recruiter scheduled screen"},
    )
    assert fb.status_code == 200
    assert "fast_reply" in (fb.json().get("notes_md") or "")


async def test_jobs_pagination_has_no_duplicates_and_matches_kpi(client: AsyncClient) -> None:
    tok = await _register_candidate(client)
    hdr = {"Authorization": f"Bearer {tok}"}

    await client.patch(
        "/api/v1/onboarding/candidate",
        headers=hdr,
        json={
            "headline": "Backend Python Engineer",
            "target_roles": ["Backend Engineer", "Python Engineer"],
            "skills_json": ["Python", "FastAPI", "PostgreSQL"],
            "target_locations": ["Remote"],
            "work_modes": ["remote"],
            "complete_onboarding": True,
        },
    )

    for i in range(25):
        await client.post(
            "/api/v1/jobs/capture",
            headers=hdr,
            json={
                "title": f"Python Backend Engineer {i}",
                "company_name": f"CloudLab {i}",
                "source_url": f"https://jobs.lever.co/cloudlab-{i}/role-{uuid4().hex[:5]}",
                "source_type": "ats_direct",
                "description_raw": "Python, FastAPI, PostgreSQL, Redis distributed APIs.",
                "work_mode": "remote",
            },
        )

    p1 = await client.get("/api/v1/jobs?sort=best_match&limit=20&offset=0", headers=hdr)
    assert p1.status_code == 200
    d1 = p1.json()
    assert len(d1["items"]) == 20
    assert d1["total"] == 25
    assert d1["has_more"] is True
    assert d1["next_offset"] == 20

    p2 = await client.get(f"/api/v1/jobs?sort=best_match&limit=20&offset={d1['next_offset']}", headers=hdr)
    assert p2.status_code == 200
    d2 = p2.json()
    assert len(d2["items"]) == 5
    assert d2["has_more"] is False
    assert d2["next_offset"] is None

    ids1 = {j["id"] for j in d1["items"]}
    ids2 = {j["id"] for j in d2["items"]}
    assert ids1.isdisjoint(ids2), "Duplicate job IDs across pages!"

    ob = await client.get("/api/v1/onboarding/state", headers=hdr)
    assert ob.json()["matched_jobs_count"] == d1["total"]
