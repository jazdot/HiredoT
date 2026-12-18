"""Redis-backed sliding-window rate limiter."""
import time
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
