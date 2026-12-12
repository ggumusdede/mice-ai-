#!/usr/bin/env bash
# Every start: API (+ worker) and the built web app on :4173 (vite preview proxies /api → :3001).
set -euo pipefail
cd "$(dirname "$0")/.."
. .devcontainer/env.sh
mkdir -p .devcontainer/logs
for i in $(seq 1 90); do (echo > /dev/tcp/127.0.0.1/5432) 2>/dev/null && break; sleep 1; done; sleep 2
pkill -f "src/server.ts" 2>/dev/null || true; pkill -f "src/worker.ts" 2>/dev/null || true; pkill -f "vite preview" 2>/dev/null || true
nohup npm start -w apps/api > .devcontainer/logs/api.log 2>&1 &
nohup npm run worker -w apps/api > .devcontainer/logs/worker.log 2>&1 &
(cd apps/web && nohup npx vite preview --host 0.0.0.0 --port 4173 --strictPort > ../../.devcontainer/logs/web.log 2>&1 &)
echo "World MICE Club demo: ${PUBLIC_BASE_URL}  (admin@demo.test / demo1234)"
