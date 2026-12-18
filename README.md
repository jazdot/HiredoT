# HiredoT — Hired On Time

Production-grade decoupled monorepo for **HiredoT** (`HIRED ON TIME`): job discovery portal, AI career intelligence engine, fact-locked Typst resume studio, email-synced CRM, employer portal, Chromium companion extension, and Streamable-HTTP MCP server.

## Architecture
- `services/api`: Python 3.12 FastAPI, async SQLAlchemy 2.0, Alembic, PostgreSQL 16 (`pgvector`, `pg_trgm`), Redis + ARQ workers, Typst + `pypdf` ATS verifier, LiteLLM BYOK router, `/mcp` server.
- `services/ats-bridge`: Node.js 22 ESM bridge wrapping `vendor/career-ops` modules (`providers/*`, `url-key.mjs`, `liveness-api.mjs`, `verify-cv-facts.mjs`, `verify-cv-structure.mjs`, `cv-title-check.mjs`, `story-provenance-check.mjs`).
- `apps/web`: React 19 + Vite + TypeScript + Tailwind CSS + TanStack Query + `vite-plugin-pwa` (Custom C6 Warm Alabaster & Onyx design system).
- `apps/extension`: Manifest V3 Chromium extension sharing TypeScript DTOs (`packages/shared-dto`) with strict human-in-the-loop non-submit guard.

## Quick Start (Docker Compose)
```bash
cp .env.example .env
./scripts/bootstrap.sh
docker compose -f infra/docker-compose.dev.yml down
docker compose --env-file .env -f infra/docker-compose.yml up -d --build --wait
docker compose -f infra/docker-compose.yml exec -T api python /app/scripts/seed_demo.py
```

Default HTTP entrypoint: `http://localhost:8088` (configurable via `CADDY_HTTP_PORT` / `SITE_ADDRESS`).

Demo accounts (after `scripts/seed_demo.py`):
- Candidate: `demo@hiredot.app` / `HiredoT2026!`
- Employer: `talent@ontime.dev` / `HiredoT2026!`
