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

    # Option A (private/invite-only) vs Option B (public) access & shared-LLM guardrails
    allow_public_registration: bool = False
    allow_onboarding_llm_parse: bool = True
    registration_invite_codes: str = ""
    lab_llm_allowed_emails: str = ""
    cors_origins: str = ""
    trusted_proxy_cidrs: str = "127.0.0.1/32,::1/128,172.16.0.0/12,10.120.11.111/32"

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

    # doTongue Studio (VoXtream3 TTS proxy — server-side only)
    dotongue_tts_base_url: str = "http://10.120.11.164:8000"
    dotongue_tts_api_key: str = ""
    dotongue_storage_dir: str = "/app/storage/dotongue"

    admin_emails: str = ""

    def resolved_dotongue_api_key(self) -> str:
        return (self.dotongue_tts_api_key or self.default_llm_api_key or "").strip()

    def parsed_invite_codes(self) -> set[str]:
        return {c.strip() for c in (self.registration_invite_codes or "").split(",") if c.strip()}

    def parsed_lab_llm_emails(self) -> set[str]:
        return {e.strip().lower() for e in (self.lab_llm_allowed_emails or "").split(",") if e.strip()}

    def parsed_admin_emails(self) -> set[str]:
        return {e.strip().lower() for e in (self.admin_emails or "").split(",") if e.strip()}

    def parsed_cors_origins(self) -> list[str]:
        extra = [o.strip() for o in (self.cors_origins or "").split(",") if o.strip()]
        origins = [
            *extra,
            self.app_base_url,
            "http://localhost:5173",
            "http://127.0.0.1:5173",
            "http://localhost:4173",
            "http://10.120.12.12:5173",
        ]
        return list(dict.fromkeys([o for o in origins if o]))


@lru_cache
def get_settings() -> Settings:
    return Settings()
