#!/usr/bin/env bash
set -euo pipefail
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

echo "[1/4] Extracting brand assets..."
mkdir -p apps/web/public/brand
unzip -oq assets-src/hiredot-logo-kit.zip -d apps/web/public/brand/
cp apps/web/public/brand/icons/favicon.ico apps/web/public/favicon.ico
cp apps/web/public/brand/icons/favicon-16.png apps/web/public/favicon-16.png
cp apps/web/public/brand/icons/favicon-32.png apps/web/public/favicon-32.png

echo "[2/4] Ensuring pinned shallow vendor clones from vendor/UPSTREAM_PINS.json..."
mkdir -p vendor
python3 - << "PYEOF"
import json, subprocess, pathlib
pins = json.loads(pathlib.Path("vendor/UPSTREAM_PINS.json").read_text())
for name, meta in pins.items():
    dest = pathlib.Path("vendor") / name
    repo = meta["repo"]
    sha = meta["commit"]
    if not (dest / ".git").exists():
        subprocess.check_call(["git", "clone", "--depth", "1", repo, str(dest)])
    current = subprocess.check_output(["git", "-C", str(dest), "rev-parse", "HEAD"], text=True).strip()
    if current != sha:
        subprocess.check_call(["git", "-C", str(dest), "fetch", "--depth", "1", "origin", sha])
        subprocess.check_call(["git", "-C", str(dest), "checkout", "--detach", sha])
    print(f"  Pinned {name} @ {sha[:7]}")
PYEOF

echo "[3/4] Checking toolchain..."
export PATH="$HOME/.local/bin:$PATH"
for cmd in git docker python3 node npm uv typst; do
  if command -v "$cmd" >/dev/null 2>&1; then
    echo "  OK: $cmd ($(command -v "$cmd"))"
  else
    echo "  WARN: $cmd not found in PATH"
  fi
done

echo "[4/4] Starting dev database & redis..."
docker compose -f infra/docker-compose.dev.yml up -d --wait
echo "Bootstrap complete."
