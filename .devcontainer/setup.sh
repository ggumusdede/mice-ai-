#!/usr/bin/env bash
# One-time: install, migrate, seed demo data, build the web app. Demo only (AI_PROVIDER=mock, fixed demo secrets).
set -euo pipefail
cd "$(dirname "$0")/.."
. .devcontainer/env.sh
npm ci
for i in $(seq 1 90); do (echo > /dev/tcp/127.0.0.1/5432) 2>/dev/null && break; sleep 1; done; sleep 2
npm run migrate -w apps/api
npm run seed -w apps/api -- --reset
(cd apps/web && npx vite build)
echo "Kurulum tamam. Giriş: admin@demo.test / demo1234"
