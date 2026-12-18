"""Liveness and readiness probes."""
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.rate_limit import get_redis

router = APIRouter(tags=["health"])


@router.get("/health/live")
async def health_live() -> dict:
    return {"status": "ok", "service": "hiredot-api"}


@router.get("/health/ready")
async def health_ready(db: AsyncSession = Depends(get_db)) -> dict:
    try:
        await db.execute(text("SELECT 1"))
        pong = await get_redis().ping()
        if not pong:
            raise RuntimeError("Redis ping failed")
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f"Dependencies not ready: {exc}",
        ) from exc
    return {"status": "ready", "postgres": "ok", "redis": "ok"}
