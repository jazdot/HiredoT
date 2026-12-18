#!/bin/sh
set -eu

RAW_CIDRS="${TRUSTED_PROXY_CIDRS:-127.0.0.1/32,::1/128,172.16.0.0/12,10.120.11.111/32}"
export CADDY_TRUSTED_PROXIES="$(printf '%s' "$RAW_CIDRS" | tr ',' ' ')"

if [ "${HIREDOT_LOCAL_TLS:-false}" = "true" ]; then
  export SITE_ADDRESS="${HIREDOT_DOMAIN:-localhost}"
  export TLS_DIRECTIVE="tls internal"
elif [ -n "${HIREDOT_DOMAIN:-}" ]; then
  export SITE_ADDRESS="${HIREDOT_DOMAIN}"
  export TLS_DIRECTIVE=""
else
  export SITE_ADDRESS="${SITE_ADDRESS:-:80}"
  export TLS_DIRECTIVE=""
fi

exec caddy run --config /etc/caddy/Caddyfile --adapter caddyfile
