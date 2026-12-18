#!/bin/sh
set -eu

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
