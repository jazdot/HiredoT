# HiredoT — Hired On Time

Production-grade decoupled monorepo for **HiredoT** (`HIRED ON TIME`): job discovery portal, AI career intelligence engine, fact-locked Typst resume studio, email-synced CRM, employer portal, Chromium companion extension, and Streamable-HTTP MCP server.

## Architecture
- `services/api`: Python 3.12 FastAPI, async SQLAlchemy 2.0, Alembic, PostgreSQL 16 (`pgvector`, `pg_trgm`), Redis + ARQ workers, Typst + `pypdf` ATS verifier, LiteLLM BYOK router, `/mcp` server.
- `services/ats-bridge`: Node.js 22 ESM bridge (`:8091` internal-only) wrapping `vendor/career-ops` modules (`providers/*`, `url-key.mjs`, `liveness-api.mjs`, `verify-cv-facts.mjs`, `verify-cv-structure.mjs`, `cv-title-check.mjs`, `story-provenance-check.mjs`) with multi-hop DNS/IP SSRF defense.
- `apps/web`: React 19 + Vite + TypeScript + Tailwind CSS + TanStack Query + `vite-plugin-pwa` (Custom C6 Warm Alabaster & Onyx design system).
- `apps/extension`: Manifest V3 Chromium extension sharing TypeScript DTOs (`packages/shared-dto`) with non-destructive raw JD confirmation and strict non-submit autofill guard.

## 1. Fresh-Machine Bootstrap
```bash
git clone git@github.com:jazdot/HiredoT.git && cd HiredoT
cp .env.example .env
# Generate strong JWT & Fernet keys in .env:
python3 -c "import base64, os, secrets; print(\"JWT_SECRET_KEY=\" + secrets.token_urlsafe(48)); print(\"FERNET_ENCRYPTION_KEY=\" + base64.urlsafe_b64encode(os.urandom(32)).decode())" >> .env
./scripts/bootstrap.sh
docker compose -f infra/docker-compose.dev.yml down
```

## 2. Production VPS Deployment (Public Auto-HTTPS via Caddy)
Point your DNS `A` record to your VPS, set ports `80`/`443` and `HIREDOT_DOMAIN` in `.env`, then run:
```bash
CADDY_HTTP_PORT=80 CADDY_HTTPS_PORT=443 HIREDOT_DOMAIN=app.yourdomain.com APP_BASE_URL=https://app.yourdomain.com COOKIE_SECURE=true \
  docker compose --env-file .env -f infra/docker-compose.yml up -d --build --wait
```

## 3. Instant Mobile PWA Install via Tailscale HTTPS (Zero Cert Warnings)
Run the stack locally on port `8088` and expose it over Tailscale HTTPS for Android/iOS PWA installation + Web Share Target:
```bash
docker compose --env-file .env -f infra/docker-compose.yml up -d --build --wait
tailscale serve --bg 8088
```
Then open the `https://<machine>.<tailnet>.ts.net` URL on mobile Chrome/Safari and tap **Install App / Add to Home Screen**.

For local LAN self-signed HTTPS without Tailscale, set `HIREDOT_LOCAL_TLS=true` (uses Caddy `tls internal`).

## Demo Data Seeding (Opt-In Only)
Demo seeding is disabled by default (`ALLOW_DEMO_SEED=false`). To seed sample data in development:
```bash
docker compose -f infra/docker-compose.yml exec -T -e ALLOW_DEMO_SEED=true api python /app/scripts/seed_demo.py
```
- Candidate Demo: `demo@hiredot.app` / `HiredoT2026!`
- Employer Demo: `talent@ontime.dev` / `HiredoT2026!`
