"""Gate 3 tests: live ATS bridge health, 3-stage dedup + direct URL promotion, rate limit & circuit breaker."""
import os
import subprocess
import time
from datetime import UTC, datetime, timedelta

import httpx
import pandas as pd
import pytest
from httpx import AsyncClient
from sqlalchemy import select

from app.core.database import get_session_factory
from app.ingestion.ats_bridge_client import AtsBridgeClient
from app.ingestion.deduplicator import IncomingJobPayload, upsert_canonical_job
from app.ingestion.jobspy_adapter import (
    ScrapeRequest,
    is_circuit_open,
    reset_board_circuit,
    run_jobspy_ingestion,
)
from app.ingestion.liveness import sweep_stale_live_jobs
from app.models.jobs import CanonicalJob, IngestionRun, JobSource


@pytest.fixture(scope="module")
def ats_bridge_proc():
    env = os.environ.copy()
    env["ATS_BRIDGE_PORT"] = "8091"
    env["ATS_BRIDGE_HOST"] = "127.0.0.1"
    proc = subprocess.Popen(
        ["node", "server.mjs"],
        cwd=os.path.abspath(os.path.join(os.path.dirname(__file__), "../../ats-bridge")),
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    deadline = time.time() + 10
    while time.time() < deadline:
        try:
            r = httpx.get("http://127.0.0.1:8091/health", timeout=1.0)
            if r.status_code == 200:
                break
        except Exception:
            time.sleep(0.2)
    else:
        proc.kill()
        raise RuntimeError("ats-bridge failed to start on 8091")
    yield proc
    proc.terminate()
    proc.wait(timeout=5)


async def test_ats_bridge_live_health_and_url_key(ats_bridge_proc) -> None:
    bridge = AtsBridgeClient("http://127.0.0.1:8091")
    health = await bridge.health()
    assert health["status"] == "ok"
    assert health["providerCount"] > 50

    uk = await bridge.url_key(
        "https://jobs.ashbyhq.com/acme/role-123/?utm_source=linkedin&trk=abc"
    )
    assert uk["normalized_url"] == "https://jobs.ashbyhq.com/acme/role-123"


async def test_three_stage_dedup_collapses_3_postings_and_promotes_direct_ats(
    ats_bridge_proc, client: AsyncClient
) -> None:
    bridge = AtsBridgeClient("http://127.0.0.1:8091")
    jd_base = (
        "We are seeking a Senior Distributed Systems Engineer to build high-throughput "
        "Python and PostgreSQL ingestion pipelines with Redis queues, observability, and APIs. "
        "You will design resilient microservices, own production SLAs, and mentor engineers."
    )

    factory = get_session_factory()
    async with factory() as db:
        # 1. LinkedIn aggregator posting
        r1 = await upsert_canonical_job(
            db,
            IncomingJobPayload(
                title="Senior Distributed Systems Engineer",
                company_name="Acme Robotics",
                source_url="https://www.linkedin.com/jobs/view/99887766?trk=public_jobs",
                source_type="linkedin",
                description_raw=jd_base,
                location_raw="San Francisco, CA",
                location_country="USA",
                work_mode="hybrid",
            ),
            bridge=bridge,
        )
        assert r1.created is True

        # 2. Indeed aggregator posting (same role, tiny minor wording difference)
        r2 = await upsert_canonical_job(
            db,
            IncomingJobPayload(
                title="Senior Distributed Systems Engineer",
                company_name="Acme Robotics",
                source_url="https://www.indeed.com/viewjob?jk=abc123&from=serp",
                source_type="indeed",
                description_raw=jd_base + " Apply today.",
                location_raw="San Francisco, CA",
                location_country="USA",
                work_mode="hybrid",
            ),
            bridge=bridge,
        )
        assert r2.created is False
        assert r2.deduped is True
        assert r2.canonical_job.id == r1.canonical_job.id

        # 3. Direct Ashby ATS posting -> MUST collapse into same canonical job & promote direct URL!
        r3 = await upsert_canonical_job(
            db,
            IncomingJobPayload(
                title="Senior Distributed Systems Engineer",
                company_name="Acme Robotics",
                source_url="https://jobs.ashbyhq.com/acme-robotics/dist-sys-eng?utm_source=web",
                source_type="ats_direct",
                description_raw=jd_base,
                location_raw="San Francisco, CA",
                location_country="USA",
                work_mode="hybrid",
                ats_provider="ashby",
            ),
            bridge=bridge,
        )
        assert r3.created is False
        assert r3.deduped is True
        assert r3.canonical_job.id == r1.canonical_job.id
        await db.commit()

        jobs = (await db.execute(select(CanonicalJob))).scalars().all()
        assert len(jobs) == 1
        assert jobs[0].direct_apply_url == "https://jobs.ashbyhq.com/acme-robotics/dist-sys-eng"
        assert jobs[0].trust_flags_json["has_direct_ats"] is True

        sources = (await db.execute(select(JobSource))).scalars().all()
        assert len(sources) == 3

        # 4. Repost check >= 7 days later increments repost_count_90d
        future_now = datetime.now(UTC) + timedelta(days=10)
        r4 = await upsert_canonical_job(
            db,
            IncomingJobPayload(
                title="Senior Distributed Systems Engineer",
                company_name="Acme Robotics",
                source_url="https://www.glassdoor.com/job-listing/acme-dist-sys-JL_123.htm",
                source_type="glassdoor",
                description_raw=jd_base,
                location_raw="San Francisco, CA",
                location_country="USA",
            ),
            bridge=bridge,
            now=future_now,
        )
        assert r4.reposted is True
        assert r4.canonical_job.repost_count_90d == 1


async def test_jobspy_rate_limiter_circuit_breaker_and_telemetry(ats_bridge_proc) -> None:
    factory = get_session_factory()
    bridge = AtsBridgeClient("http://127.0.0.1:8091")

    def fake_scraper_ok(**kwargs):
        return pd.DataFrame(
            [
                {
                    "title": "Backend Engineer",
                    "company": "Vortex AI",
                    "job_url": "https://www.indeed.com/viewjob?jk=vortex1",
                    "job_url_direct": "https://boards.greenhouse.io/vortex/jobs/111",
                    "location": "Dubai, UAE",
                    "country": "UAE",
                    "is_remote": False,
                    "description": "Build scalable FastAPI services on PostgreSQL.",
                }
            ]
        )

    def fake_scraper_429(**kwargs):
        raise RuntimeError("HTTP 429 Too Many Requests from board")

    async with factory() as db:
        await reset_board_circuit("naukri")
        await reset_board_circuit("glassdoor")

        # Run 1: successful scrape
        out1 = await run_jobspy_ingestion(
            db,
            ScrapeRequest(site_names=["naukri"], search_term="backend", location="Bengaluru"),
            bridge=bridge,
            scrape_fn=fake_scraper_ok,
        )
        assert out1.jobs_found == 1
        assert out1.jobs_new == 1
        assert not out1.errors

        # Run 2: simulated 429 trips circuit breaker & records IngestionRun error telemetry
        out2 = await run_jobspy_ingestion(
            db,
            ScrapeRequest(site_names=["glassdoor"], search_term="backend", location="Remote"),
            bridge=bridge,
            scrape_fn=fake_scraper_429,
        )
        assert len(out2.errors) == 1
        assert "429" in out2.errors[0]
        assert await is_circuit_open("glassdoor") is True

        # Run 3: open circuit skips glassdoor cleanly with warning
        out3 = await run_jobspy_ingestion(
            db,
            ScrapeRequest(site_names=["glassdoor"], search_term="backend", location="Remote"),
            bridge=bridge,
            scrape_fn=fake_scraper_ok,
        )
        assert any("Circuit breaker open" in w for w in out3.warnings)
        runs = (await db.execute(select(IngestionRun))).scalars().all()
        assert len(runs) == 3


async def test_liveness_sweeper_and_ssrf_guard(ats_bridge_proc) -> None:
    bridge = AtsBridgeClient("http://127.0.0.1:8091")
    # SSRF guard must block private IP / loopback checks
    ssrf_verdict = await bridge.check_liveness("http://127.0.0.1:8000/secret")
    assert ssrf_verdict["result"] == "invalid"

    # Sweeper marks expired jobs
    class MockExpiredBridge(AtsBridgeClient):
        async def check_liveness(self, url: str, expected_title: str = "") -> dict:
            return {"result": "expired", "code": "http_410", "reason": "Gone"}

    factory = get_session_factory()
    async with factory() as db:
        old_time = datetime.now(UTC) - timedelta(hours=72)
        res = await upsert_canonical_job(
            db,
            IncomingJobPayload(
                title="Old Listing",
                company_name="Legacy Co",
                source_url="https://jobs.lever.co/legacy/old-role-1",
                source_type="ats_direct",
                description_raw="Old listing description.",
            ),
            bridge=bridge,
            now=old_time,
        )
        await db.commit()

        sweep = await sweep_stale_live_jobs(db, stale_hours=48, bridge=MockExpiredBridge())
        assert sweep["checked"] == 1
        assert sweep["expired"] == 1
        job = await db.get(CanonicalJob, res.canonical_job.id)
        assert job.status == "expired"
