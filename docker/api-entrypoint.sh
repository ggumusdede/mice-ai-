#!/bin/sh
# API container entrypoint.
#   serve   (default)  start the API as mice_app (DATABASE_URL); MIGRATE_ON_START=1 → run `migrate` first
#   migrate            apply migrations as the owner role (MIGRATION_DATABASE_URL); APP_DB_PASSWORD → ALTER ROLE mice_app
#   worker [--once]    follow-up / digest / outbox-retry worker loop (touches /tmp/worker-heartbeat every tick)
#   worker-health      exit 0 if the worker heartbeat file is fresh (compose healthcheck of the worker)
#   bootstrap --agency "…" --admin-email … --admin-name "…" [--base-currency EUR|TRY|USD] [--iata yes|no] [--reissue-link]
#                      production: ONE real agency + first admin, prints a one-time setup link (no demo data, no password).
#                      Needs MIGRATION_DATABASE_URL (owner, tenants row only) and DATABASE_URL (mice_app).
#   seed [--reset]     demo tenant (never in production)
set -eu
TSX="/app/node_modules/.bin/tsx --no-experimental-require-module"
cd /app/apps/api
cmd="${1:-serve}"
[ "$#" -gt 0 ] && shift
case "$cmd" in
  serve)
    if [ "${MIGRATE_ON_START:-0}" = "1" ]; then $TSX src/db/bootstrap.ts; fi
    exec $TSX src/server.ts "$@" ;;
  migrate) exec $TSX src/db/bootstrap.ts "$@" ;;
  worker)  exec $TSX src/worker.ts "$@" ;;
  worker-health)
    max="${WORKER_STALE_SECONDS:-900}"
    f=/tmp/worker-heartbeat
    [ -f "$f" ] || exit 1
    age=$(( $(date +%s) - $(stat -c %Y "$f") ))
    [ "$age" -le "$max" ] || { echo "worker heartbeat stale: ${age}s"; exit 1; }
    exit 0 ;;
  bootstrap) exec $TSX src/db/bootstrap-tenant.ts "$@" ;;
  seed)    exec $TSX src/db/seed.ts "$@" ;;
  *)       exec "$cmd" "$@" ;;
esac
