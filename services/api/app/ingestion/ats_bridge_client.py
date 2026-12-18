"""Async HTTP client for the internal Node.js ats-bridge service."""
from typing import Any
import httpx

from app.core.config import get_settings


class AtsBridgeClient:
    def __init__(self, base_url: str | None = None, timeout: float = 20.0) -> None:
        self.base_url = (base_url or get_settings().ats_bridge_url).rstrip("/")
        self.timeout = timeout

    async def _get(self, path: str) -> dict[str, Any]:
        async with httpx.AsyncClient(timeout=self.timeout) as client:
            resp = await client.get(f"{self.base_url}{path}")
            resp.raise_for_status()
            return resp.json()

    async def _post(self, path: str, payload: dict[str, Any]) -> dict[str, Any]:
        async with httpx.AsyncClient(timeout=self.timeout) as client:
            resp = await client.post(f"{self.base_url}{path}", json=payload)
            resp.raise_for_status()
            return resp.json()

    async def health(self) -> dict[str, Any]:
        return await self._get("/health")

    async def url_key(self, url: str) -> dict[str, Any]:
        return await self._post("/url-key", {"url": url})

    async def scan_company(
        self,
        name: str,
        careers_url: str,
        provider: str | None = None,
        board_token: str | None = None,
        limit: int = 100,
    ) -> dict[str, Any]:
        return await self._post(
            "/scan",
            {
                "name": name,
                "careers_url": careers_url,
                "provider": provider,
                "board_token": board_token,
                "limit": limit,
            },
        )

    async def check_liveness(self, url: str, expected_title: str = "") -> dict[str, Any]:
        return await self._post(
            "/liveness", {"url": url, "expected_title": expected_title}
        )

    async def verify_cv(
        self, tailored_resume: dict[str, Any], master_profile: dict[str, Any]
    ) -> dict[str, Any]:
        return await self._post(
            "/verify-cv",
            {"tailored_resume": tailored_resume, "master_profile": master_profile},
        )

    async def verify_story(
        self, story: dict[str, Any], master_profile: dict[str, Any]
    ) -> dict[str, Any]:
        return await self._post(
            "/verify-story", {"story": story, "master_profile": master_profile}
        )
