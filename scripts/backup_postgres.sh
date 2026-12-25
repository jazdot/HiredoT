#!/usr/bin/env bash
set -euo pipefail

BACKUP_DIR="/home/ros/hiredot-backups"
COMPOSE_FILE="/home/ros/HiredoT/infra/docker-compose.yml"
ENV_FILE="/home/ros/HiredoT/.env"
RETENTION_DAYS=7

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

TS="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_FILE="${BACKUP_DIR}/hiredot-${TS}.sql.gz"
TMP_FILE="${OUT_FILE}.tmp"

docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" exec -T postgres \
  pg_dump -U hiredot -d hiredot --no-owner --no-privileges \
  | gzip -9 > "$TMP_FILE"

gzip -t "$TMP_FILE"
mv -f "$TMP_FILE" "$OUT_FILE"
chmod 600 "$OUT_FILE"

find "$BACKUP_DIR" -maxdepth 1 -name "hiredot-*.sql.gz" -type f -mtime +"$RETENTION_DAYS" -delete
echo "BACKUP_OK: $OUT_FILE ($(stat -c%s "$OUT_FILE") bytes)"
