#!/usr/bin/env bash
# Codespace setup: installs the pinned uv + Harbor, checks Docker, prints versions.
# Idempotent (safe to re-run). Never reads, prints, or writes API keys.
set -euo pipefail

HARBOR_VERSION="0.28.0"   # pinned; see notes/harbor-findings.md
UV_VERSION="0.13.13"      # pinned
PI_VERSION="1.8.0"        # informational: Harbor installs Pi inside each task container (scripts/smoke.sh pins it)

export PATH="$HOME/.local/bin:$PATH"

# 1. uv (pinned)
if command -v uv >/dev/null 2>&1 && [ "$(uv --version | awk '{print $2}')" = "$UV_VERSION" ]; then
  echo "[setup] uv $UV_VERSION already installed"
else
  echo "[setup] installing uv==$UV_VERSION"
  python3 -m pip install --user --quiet "uv==${UV_VERSION}"
fi

# 2. Harbor (pinned), as an isolated uv tool
if command -v harbor >/dev/null 2>&1 && [ "$(harbor --version 2>/dev/null | tail -n1)" = "$HARBOR_VERSION" ]; then
  echo "[setup] harbor $HARBOR_VERSION already installed"
else
  echo "[setup] installing harbor==$HARBOR_VERSION"
  uv tool install --force --python 3.12 "harbor==${HARBOR_VERSION}"
fi

# 3. Versions
echo
echo "== versions =="
echo "python : $(python3 --version 2>&1)"
echo "uv     : $(uv --version)"
echo "harbor : $(harbor --version | tail -n1)"
echo "node   : $(node --version 2>/dev/null || echo 'not found')"
echo "npm    : $(npm --version 2>/dev/null || echo 'not found')"
echo "pi     : $PI_VERSION (pinned; installed per-trial inside the task container by Harbor)"
echo "docker : $(docker --version 2>/dev/null || echo 'not found')"
if [ -n "${GEMINI_API_KEY:-}" ]; then
  echo "GEMINI_API_KEY : set"
else
  echo "GEMINI_API_KEY : NOT set (add it as a Codespaces secret before running scripts/smoke.sh)"
fi

# 4. Docker daemon check (docker-in-docker may take a few seconds to start)
echo
echo "== docker info =="
for _ in $(seq 1 30); do
  if docker info >/dev/null 2>&1; then
    docker info --format 'server {{.ServerVersion}} | {{.NCPU}} CPUs | {{.MemTotal}} bytes RAM | storage driver {{.Driver}}'
    echo "[setup] OK"
    exit 0
  fi
  sleep 2
done
echo "[setup] ERROR: 'docker info' failed after 60s; the Docker daemon is not reachable." >&2
exit 1
