"""Application settings loaded from environment variables."""
from functools import lru_cache
from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(Path(__file__).resolve().parents[3] / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    hiredot_env: str = "development"
    app_base_url: str = "http://localhost:5173"
    api_base_url: str = "http://localhost:8000"
    ats_bridge_url: str = "http://127.0.0.1:8091"

    database_url: str = "postgresql+asyncpg://hiredot:hiredot_dev_pass@127.0.0.1:5432/hiredot"
    redis_url: str = "redis://127.0.0.1:6379/0"

    jwt_secret_key: str = "dev-jwt-secret-change-in-production-min-32-chars"
    jwt_algorithm: str = "HS256"
    jwt_access_expire_minutes: int = 30
    jwt_refresh_expire_days: int = 30
    fernet_encryption_key: str = ""
    cookie_secure: bool = False

    default_llm_provider: str = "openai_compatible"
    default_llm_base_url: str = "http://10.120.11.164:8000/v1"
    default_llm_api_key: str = ""
    default_model_fast: str = "hiredot-fast"
    default_model_deep: str = "hiredot-deep"
    default_embedding_model: str = "gte-modernbert-base"
    llm_request_timeout_seconds: float = 420.0
    ollama_base_url: str = "http://127.0.0.1:11434"
    openai_api_key: str = ""
    gemini_api_key: str = ""
    anthropic_api_key: str = ""

    jobspy_proxies: str = ""
    inbound_email_domain: str = "inbound.hiredot.app"
    inbound_webhook_secret: str = "dev-inbound-secret"
    pdf_storage_dir: str = "./storage/resumes"


@lru_cache
def get_settings() -> Settings:
    return Settings()
