"""Fernet encryption, password hashing, and token digest utilities."""
import base64
import hashlib
import hmac
import secrets
from functools import lru_cache

import bcrypt
from cryptography.fernet import Fernet

from app.core.config import get_settings


@lru_cache
def _get_fernet() -> Fernet:
    settings = get_settings()
    raw_key = settings.fernet_encryption_key.strip()
    if raw_key:
        return Fernet(raw_key.encode("utf-8"))
    if settings.hiredot_env == "production":
        raise RuntimeError("FERNET_ENCRYPTION_KEY must be set in production")
    digest = hashlib.sha256(settings.jwt_secret_key.encode("utf-8")).digest()
    return Fernet(base64.urlsafe_b64encode(digest))


def encrypt_secret(plaintext: str) -> str:
    """Encrypt sensitive credentials (BYOK API keys, IMAP passwords) using Fernet."""
    return _get_fernet().encrypt(plaintext.encode("utf-8")).decode("utf-8")


def decrypt_secret(ciphertext: str) -> str:
    """Decrypt Fernet-encrypted credentials."""
    return _get_fernet().decrypt(ciphertext.encode("utf-8")).decode("utf-8")


def hash_password(password: str) -> str:
    """Hash a user password with bcrypt."""
    return bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")


def verify_password(password: str, password_hash: str) -> bool:
    """Verify plaintext password against stored bcrypt hash."""
    return bcrypt.checkpw(password.encode("utf-8"), password_hash.encode("utf-8"))


def sha256_hex(value: str) -> str:
    """Compute SHA-256 hex digest for refresh tokens and API keys."""
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def generate_api_key() -> tuple[str, str, str]:
    """Return (raw_key, key_prefix, key_hash) for hdt_ scoped API keys."""
    token = secrets.token_urlsafe(32)
    raw_key = f"hdt_{token}"
    return raw_key, raw_key[:12], sha256_hex(raw_key)


def generate_refresh_token() -> tuple[str, str]:
    """Return (raw_refresh_token, token_hash)."""
    raw = secrets.token_urlsafe(48)
    return raw, sha256_hex(raw)


def constant_time_equals(a: str, b: str) -> bool:
    return hmac.compare_digest(a.encode("utf-8"), b.encode("utf-8"))
