"""Pytest fixtures for async FastAPI and PostgreSQL integration testing."""
import os

os.environ.setdefault("ALLOW_PUBLIC_REGISTRATION", "true")
os.environ.setdefault("COOKIE_SECURE", "false")
os.environ.setdefault("LAB_LLM_ALLOWED_EMAILS", "")
os.environ.setdefault("ADMIN_EMAILS", "")

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text

from app.core.config import get_settings
from app.core.database import get_engine, reset_engine
from app.core.rate_limit import close_redis, get_redis
from app.main import app


@pytest.fixture(autouse=True)
async def clean_state():
    await reset_engine()
    yield
    engine = get_engine()
    async with engine.begin() as conn:
        await conn.execute(
            text(
                "TRUNCATE TABLE "
                "ai_usage_logs, employer_profiles, inbound_email_logs, notifications, "
                "saved_searches, tasks, interviews, contacts, application_events, "
                "applications, tailored_resumes, job_evaluations, star_stories, "
                "candidate_profiles, ingestion_runs, job_sources, canonical_jobs, "
                "company_watchlists, companies, user_email_configs, user_ai_configs, "
                "api_keys, access_codes, refresh_tokens, users RESTART IDENTITY CASCADE"
            )
        )
    try:
        r = get_redis()
        keys = await r.keys("rl*")
        if keys:
            await r.delete(*keys)
    except Exception:
        pass
    await close_redis()
    await reset_engine()
    get_settings.cache_clear()


@pytest.fixture
async def client() -> AsyncClient:
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://testserver") as ac:
        yield ac
