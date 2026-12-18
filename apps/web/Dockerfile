FROM node:22-slim AS builder
WORKDIR /app
COPY packages/shared-dto /app/packages/shared-dto
COPY apps/web/package.json apps/web/package-lock.json* /app/apps/web/
WORKDIR /app/apps/web
RUN npm ci || npm install
COPY apps/web /app/apps/web
RUN npm run build

FROM caddy:2-alpine
COPY --from=builder /app/apps/web/dist /srv
COPY infra/Caddyfile /etc/caddy/Caddyfile
COPY infra/caddy-entrypoint.sh /usr/local/bin/caddy-entrypoint.sh
RUN chmod +x /usr/local/bin/caddy-entrypoint.sh
ENTRYPOINT ["/usr/local/bin/caddy-entrypoint.sh"]
