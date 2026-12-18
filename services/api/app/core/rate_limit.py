"""Redis-backed sliding-window rate limiter and trusted Cloudflare client IP extraction."""
import ipaddress
import time
from fastapi import HTTPException, Request, status
from redis.asyncio import Redis

from app.core.config import get_settings

_redis_client: Redis | None = None


def get_redis() -> Redis:
    global _redis_client
    if _redis_client is None:
        _redis_client = Redis.from_url(get_settings().redis_url, decode_responses=True)
    return _redis_client


async def close_redis() -> None:
    global _redis_client
    if _redis_client is not None:
        await _redis_client.aclose()
        _redis_client = None


def _is_trusted_proxy(peer_ip: str) -> bool:
    if not peer_ip:
        return False
    try:
        ip_obj = ipaddress.ip_address(peer_ip.strip())
    except ValueError:
        return False
    if ip_obj.is_loopback:
        return True
    raw_cidrs = get_settings().trusted_proxy_cidrs or ""
    for item in raw_cidrs.split(","):
        cidr = item.strip()
        if not cidr:
            continue
        try:
            if ip_obj in ipaddress.ip_network(cidr, strict=False):
                return True
        except ValueError:
            continue
    return False


def _valid_ip(raw: str | None) -> str | None:
    if not raw:
        return None
    try:
        return str(ipaddress.ip_address(raw.strip()))
    except ValueError:
        return None


def extract_client_ip(request: Request) -> str:
    """Honor CF-Connecting-IP / X-Forwarded-For ONLY when the immediate peer is a trusted proxy."""
    peer_ip = (request.client.host if request.client and request.client.host else "").strip()
    if _is_trusted_proxy(peer_ip):
        cf_ip = _valid_ip(request.headers.get("CF-Connecting-IP"))
        if cf_ip:
            return cf_ip
        xff = request.headers.get("X-Forwarded-For", "")
        if xff:
            first_ip = _valid_ip(xff.split(",")[0])
            if first_ip:
                return first_ip
    return _valid_ip(peer_ip) or "unknown"


async def check_rate_limit(key: str, max_requests: int, window_seconds: int) -> tuple[bool, int]:
    """Return (allowed, remaining) using a Redis atomic counter."""
    redis = get_redis()
    bucket = int(time.time() // window_seconds)
    rkey = f"rl:{key}:{bucket}"
    count = await redis.incr(rkey)
    if count == 1:
        await redis.expire(rkey, window_seconds + 5)
    remaining = max(0, max_requests - count)
    return count <= max_requests, remaining


async def enforce_rate_limit(key: str, max_requests: int, window_seconds: int) -> None:
    allowed, _ = await check_rate_limit(key, max_requests, window_seconds)
    if not allowed:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many requests; please wait and try again.",
            headers={"Retry-After": str(window_seconds)},
        )


async def check_auth_backoff(scope_key: str) -> None:
    """Reject requests with 429 if exponential failure lockout is active for scope_key."""
    redis = get_redis()
    ttl = await redis.ttl(f"rl_lock:{scope_key}")
    if ttl and int(ttl) > 0:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=f"Too many failed attempts; locked for {int(ttl)}s.",
            headers={"Retry-After": str(int(ttl))},
        )


async def record_auth_failure(scope_key: str, *, threshold: int = 5) -> None:
    """Track consecutive invalid auth attempts and trigger exponential backoff lockout."""
    redis = get_redis()
    fail_key = f"rl_fail:{scope_key}"
    fails = await redis.incr(fail_key)
    await redis.expire(fail_key, 900)
    if fails >= threshold:
        backoff_s = min(900, 15 * (2 ** (fails - threshold)))
        await redis.set(f"rl_lock:{scope_key}", "1", ex=backoff_s)


async def clear_auth_failures(scope_key: str) -> None:
    redis = get_redis()
    await redis.delete(f"rl_fail:{scope_key}", f"rl_lock:{scope_key}")
