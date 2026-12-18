"""HiredoT FastAPI application entrypoint."""
from contextlib import asynccontextmanager
import logging

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.core.config import get_settings
from app.core.database import reset_engine
from app.core.rate_limit import close_redis
from app.mcp import server as mcp_server
from app.routers import ai_settings, analytics, applications, auth, crm, email_sync, employer, evaluations, export, health, jobs, profile, resumes


logger = logging.getLogger("hiredot.security")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    settings = get_settings()
    if settings.jwt_secret_key.startswith(("dev-", "prod-change-me")) or len(settings.jwt_secret_key) < 32:
        logger.warning("SECURITY WARNING: JWT_SECRET_KEY uses a placeholder/weak value; rotate before production exposure.")
    if not settings.fernet_encryption_key.strip():
        logger.warning("SECURITY WARNING: FERNET_ENCRYPTION_KEY is empty; set a 32-byte urlsafe Fernet key.")
    yield
    await close_redis()
    await reset_engine()


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(
        title="HiredoT API",
        version="0.1.0",
        description="HiredoT (HIRED ON TIME) Career Intelligence & Application CRM API",
        lifespan=lifespan,
    )
    origins = [
        settings.app_base_url,
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:4173",
        "http://10.120.12.12:5173",
    ]
    app.add_middleware(
        CORSMiddleware,
        allow_origins=list(dict.fromkeys(origins)),
        allow_origin_regex=r"^(chrome-extension://.*|moz-extension://.*)$",
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    app.include_router(health.router)
    app.include_router(auth.router)
    app.include_router(jobs.router)
    app.include_router(profile.router)
    app.include_router(evaluations.router)
    app.include_router(resumes.router)
    app.include_router(ai_settings.router)
    app.include_router(applications.router)
    app.include_router(crm.router)
    app.include_router(analytics.router)
    app.include_router(email_sync.router)
    app.include_router(employer.router)
    app.include_router(export.router)
    app.include_router(mcp_server.router)
    return app


app = create_app()
