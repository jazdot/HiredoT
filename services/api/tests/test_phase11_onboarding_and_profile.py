"""Phase 11 tests: progressive onboarding, resume quick-parse, JIT persistence, watchlist/deal-breaker propagation, SSRF guard & runner logs."""
import io
import zlib

from docx import Document
from httpx import AsyncClient
from sqlalchemy import text

from app.core.database import get_engine


def _make_minimal_pdf(lines: list[str]) -> bytes:
    """Build a valid single-page PDF with real Helvetica text extractable by pypdf."""
    escaped = []
    for i, ln in enumerate(lines):
        safe = ln.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
        dy = -16 if i > 0 else 0
        escaped.append(f"0 {dy} Td ({safe}) Tj")
    stream = ("BT /F1 12 Tf 50 740 Td " + " ".join(escaped) + " ET").encode("latin1")
    compressed = zlib.compress(stream)

    objs = [
        b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
        b"2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
        b"3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n",
        f"4 0 obj\n<< /Length {len(compressed)} /Filter /FlateDecode >>\nstream\n".encode("latin1")
        + compressed
        + b"\nendstream\nendobj\n",
        b"5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
    ]
    out = bytearray(b"%PDF-1.4\n")
    offsets = [0]
    for obj in objs:
        offsets.append(len(out))
        out.extend(obj)
    xref_pos = len(out)
    out.extend(f"xref\n0 {len(offsets)}\n0000000000 65535 f \n".encode("latin1"))
    for off in offsets[1:]:
        out.extend(f"{off:010d} 00000 n \n".encode("latin1"))
    out.extend(
        f"trailer\n<< /Size {len(offsets)} /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n".encode("latin1")
    )
    return bytes(out)


def _make_docx(lines: list[str]) -> bytes:
    doc = Document()
    for ln in lines:
        doc.add_paragraph(ln)
    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue()


async def _register_candidate(client: AsyncClient, email: str = "phase11-cand@example.com") -> None:
    r = await client.post(
        "/api/v1/auth/register",
        json={
            "email": email,
            "password": "StrongPassword123!",
            "full_name": "Alex Mercer",
            "role": "candidate",
        },
    )
    assert r.status_code == 201


async def test_resume_parse_pdf_docx_and_guards(client: AsyncClient) -> None:
    await _register_candidate(client)

    pdf_bytes = _make_minimal_pdf(
        [
            "Alex Mercer",
            "Senior Python FastAPI Kubernetes Engineer",
            "7 years experience building PostgreSQL Redis microservices",
            "- Scaled FastAPI + pgvector search pipeline by 3x",
            "alex.mercer@example.com https://github.com/alexmercer",
        ]
    )
    r_pdf = await client.post(
        "/api/v1/onboarding/parse-resume",
        files={"file": ("resume.pdf", pdf_bytes, "application/pdf")},
    )
    assert r_pdf.status_code == 200
    body = r_pdf.json()
    assert body["raw_chars"] > 20
    assert "Python" in body["skills"] or "FastAPI" in body["skills"]
    assert body["years_experience"] == 7
    assert body["contact_links"]["github_url"] == "https://github.com/alexmercer"

    docx_bytes = _make_docx(
        [
            "Maya Lin",
            "Principal 5G OpenRAN Cloud Architect",
            "9 years experience with Kubernetes Terraform PyTorch",
            "- Built cloud-native telecom control planes",
        ]
    )
    r_docx = await client.post(
        "/api/v1/onboarding/parse-resume",
        files={
            "file": (
                "cv.docx",
                docx_bytes,
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            )
        },
    )
    assert r_docx.status_code == 200
    assert r_docx.json()["domain"] == "Telecom & 5G"

    # Reject non-PDF/DOCX
    r_bad = await client.post(
        "/api/v1/onboarding/parse-resume",
        files={"file": ("notes.txt", b"plain text", "text/plain")},
    )
    assert r_bad.status_code == 400

    # Reject > 5 MB upload
    big_pdf = b"%PDF-1.4\n" + (b"0" * (5 * 1024 * 1024 + 64))
    r_big = await client.post(
        "/api/v1/onboarding/parse-resume",
        files={"file": ("huge.pdf", big_pdf, "application/pdf")},
    )
    assert r_big.status_code == 413


async def test_candidate_onboarding_watchlist_jit_and_downstream_propagation(client: AsyncClient) -> None:
    await _register_candidate(client)

    # Seed two jobs in distinct companies
    j1 = await client.post(
        "/api/v1/jobs/capture",
        json={
            "title": "Staff Python Distributed Engineer",
            "company_name": "VectorScale",
            "source_url": "https://boards.greenhouse.io/vectorscale/jobs/101",
            "source_type": "ats_direct",
            "description_raw": "Build distributed Python FastAPI PostgreSQL pipelines.",
            "work_mode": "remote",
        },
    )
    assert j1.status_code == 201
    c1_id = j1.json()["job"]["company_id"]

    j2 = await client.post(
        "/api/v1/jobs/capture",
        json={
            "title": "Legacy PHP WordPress Maintainer",
            "company_name": "OldAgency",
            "source_url": "https://jobs.lever.co/oldagency/202",
            "source_type": "ats_direct",
            "description_raw": "Maintain legacy PHP templates for multiple staffing clients.",
            "work_mode": "onsite",
        },
    )
    assert j2.status_code == 201

    st0 = await client.get("/api/v1/onboarding/state")
    assert st0.status_code == 200
    assert st0.json()["onboarding_completed"] is False

    # Complete Tier-1 onboarding with watchlist + custom dream company
    res = await client.patch(
        "/api/v1/onboarding/candidate",
        json={
            "headline": "Staff Python & Distributed Systems Engineer",
            "domain": "backend",
            "seniority_band": "staff_principal",
            "years_experience": 8,
            "skills_json": ["Python", "FastAPI", "PostgreSQL"],
            "target_roles": ["Staff Backend Engineer"],
            "work_modes": ["remote"],
            "search_tempo": "selective_upgrade",
            "watchlist_company_ids": [c1_id],
            "custom_watchlist_companies": ["DreamCloud Labs"],
            "complete_onboarding": True,
        },
    )
    assert res.status_code == 200
    data = res.json()
    assert data["onboarding_completed"] is True
    assert data["readiness_score"] >= 33
    assert len(data["watchlist_company_ids"]) == 2
    assert data["matched_jobs_count"] == 1  # Phase 16 gate excludes Legacy PHP onsite
    assert data["fresh_jobs_count"] >= 2

    # Confirm embedding was written into PostgreSQL
    engine = get_engine()
    async with engine.begin() as conn:
        row = (await conn.execute(text("SELECT profile_embedding IS NOT NULL FROM candidate_profiles LIMIT 1"))).fetchone()
        assert row is not None and row[0] is True

    # Apply JIT module feed_comp + eval_rules + studio_proof (deal breakers + contact links)
    jit1 = await client.patch(
        "/api/v1/onboarding/candidate",
        json={
            "min_salary": 160000,
            "salary_currency": "USD",
            "notice_period_days": 30,
            "visa_status": "US Citizen",
            "complete_jit_module": "feed_comp",
        },
    )
    assert jit1.status_code == 200

    jit2 = await client.patch(
        "/api/v1/onboarding/candidate",
        json={
            "deal_breakers_json": {
                "exclude_keywords": ["php", "wordpress"],
                "exclude_agencies": False,
                "min_fit_score": 3.5,
            },
            "contact_links_json": {
                "phone": "+1-555-0199",
                "city": "Austin",
                "linkedin_url": "https://linkedin.com/in/alexmercer",
                "github_url": "https://github.com/alexmercer",
            },
            "complete_jit_module": "eval_rules",
        },
    )
    assert jit2.status_code == 200

    # Downstream: Feed watchlist filter + deal breaker exclusion
    feed_wl = await client.get("/api/v1/jobs?watchlist_only=true&apply_deal_breakers=true")
    assert feed_wl.status_code == 200
    titles = [item["title"] for item in feed_wl.json()["items"]]
    assert "Staff Python Distributed Engineer" in titles
    assert "Legacy PHP WordPress Maintainer" not in titles
    assert "Watchlisted" in feed_wl.json()["items"][0]["trust_pills"]

    # Downstream: Extension autofill bundle reflects updated fields
    bundle = await client.get("/api/v1/profile/autofill-bundle")
    assert bundle.status_code == 200
    b = bundle.json()
    assert b["phone"] == "+1-555-0199"
    assert b["location"] == "Austin"
    assert b["linkedin_url"] == "https://linkedin.com/in/alexmercer"
    assert b["notice_period_days"] == 30
    assert b["min_salary"] == 160000


async def test_employer_onboarding_ssrf_and_runner_logs(client: AsyncClient) -> None:
    await _register_candidate(client, email="phase11-emp@example.com")

    sw = await client.post("/api/v1/onboarding/role", json={"role": "employer"})
    assert sw.status_code == 200
    assert sw.json()["role"] == "employer"

    # SSRF block on localhost / metadata IP
    for bad_url in ("http://127.0.0.1:8000/health/live", "http://169.254.169.254/latest/meta-data/"):
        r_bad = await client.patch(
            "/api/v1/onboarding/employer",
            json={"company_name": "BadCorp", "domain": "bad.io", "ats_board_url": bad_url},
        )
        assert r_bad.status_code == 400

    r_ok = await client.patch(
        "/api/v1/onboarding/employer",
        json={
            "company_name": "NovaGrid Systems",
            "domain": "novagrid.io",
            "industry": "Cloud",
            "team_size": "51-250",
            "hiring_locations": ["Remote", "San Francisco"],
            "sla_committed_days": 10,
            "complete_onboarding": True,
        },
    )
    assert r_ok.status_code == 200
    emp = r_ok.json()
    assert emp["on_time_sla_badge"] is True
    assert emp["onboarding_completed"] is True

    # Non-admin (employer) MUST be denied Ops Runner Logs (403); Admin succeeds (200)
    denied_logs = await client.get("/api/v1/ops/runner-logs")
    assert denied_logs.status_code == 403

    r_adm = await client.post(
        "/api/v1/auth/register",
        json={
            "email": "phase11-admin@example.com",
            "password": "StrongPassword123!",
            "full_name": "Ops Admin",
            "role": "candidate",
        },
    )
    assert r_adm.status_code == 201
    adm_tok = r_adm.json()["access_token"]
    engine = get_engine()
    async with engine.begin() as conn:
        await conn.execute(text("UPDATE users SET role = 'admin' WHERE email = 'phase11-admin@example.com'"))

    logs = await client.get(
        "/api/v1/ops/runner-logs",
        headers={"Authorization": f"Bearer {adm_tok}"},
    )
    assert logs.status_code == 200
    payload = logs.json()
    assert payload["runner_status"] == "active"
    assert isinstance(payload["logs"], list)


async def test_ats_watchlist_poll_idle_without_configured_boards(client: AsyncClient) -> None:
    """Phase 12 Track 3: ATS_WATCHLIST_POLL must not log completed_with_errors when 0 valid ATS boards are watchlisted."""
    from app.workers.tasks import task_poll_ats_watchlists

    # 1. Empty DB -> returns idle cleanly, zero ingestion_runs created
    res_empty = await task_poll_ats_watchlists({})
    assert res_empty["status"] == "idle"
    assert res_empty["errors"] == []

    # 2. Seed unconfigured watchlisted company (domain only, no ats_provider/ats_board_token)
    engine = get_engine()
    async with engine.begin() as conn:
        await conn.execute(
            text(
                "INSERT INTO companies (id, slug, name, domain, watchlist_count, repost_churn_rate, response_sample_count, is_verified_employer, on_time_sla_badge) "
                "VALUES (gen_random_uuid(), 'unconfigured-demo', 'Unconfigured Demo', 'ontime.dev', 1, 0.0, 0, false, false)"
            )
        )

    res_unconfigured = await task_poll_ats_watchlists({})
    assert res_unconfigured["status"] == "idle"
    assert res_unconfigured["errors"] == []

    async with engine.begin() as conn:
        err_cnt = (
            await conn.execute(
                text(
                    "SELECT count(*) FROM ingestion_runs WHERE source_type = 'ats_watchlist_poll' AND status = 'completed_with_errors'"
                )
            )
        ).scalar_one()
        assert int(err_cnt) == 0
