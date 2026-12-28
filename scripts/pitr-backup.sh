#!/usr/bin/env bash
# pgBackRest base backup of the Docker database (WAL / PITR, docs/15 §6.2). Runs pgbackrest INSIDE the `db` container
# (docker compose exec), no database port, no host packages. Idempotent `stanza-create` first (so the first run on a new
# server also initialises the repository), `check` (forces a WAL switch and proves archive_command works), then the
# backup; pgBackRest expires old backups + WAL itself (PITR_RETENTION_DAYS, default 35 days).
#
#   cd /opt/mice && scripts/pitr-backup.sh [full|diff|incr]     # default full
#   scripts/pitr-backup.sh --info                                # backups, WAL range, repositories
#   scripts/pitr-backup.sh --dry-run [full|diff|incr]            # print the plan only
#   cron (weekly full, Sunday 03:20):
#   20 3 * * 0 cd /opt/mice && scripts/pitr-backup.sh full >> /var/log/mice-pitr.log 2>&1
#
# Environment (also read from COMPOSE_DIR/.env): PITR_ENABLED=1 PITR_STANZA=mice BACKUP_ON_FAILURE_CMD
#   COMPOSE_DIR=. COMPOSE="docker compose" DB_SERVICE=db
set -euo pipefail
# shellcheck source=scripts/lib/ops-common.sh
. "$(dirname "$0")/lib/ops-common.sh"
ops_load_env 'PITR_ENABLED|PITR_STANZA|BACKUP_ON_FAILURE_CMD'
STANZA="${PITR_STANZA:-mice}"

MODE=backup TYPE=full
while [ "$#" -gt 0 ]; do
  case "$1" in
    full|diff|incr) TYPE="$1" ;;
    --info) MODE=info ;;
    --dry-run) MODE=dry ;;
    -h|--help) sed -n '2,15p' "$0"; exit 0 ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
  shift
done

if ! ops_true "${PITR_ENABLED:-1}"; then echo "[pitr] PITR_ENABLED is off — nothing to do"; exit 0; fi
pgbr() { dc exec -T --user postgres "$DB_SERVICE" pgbackrest --stanza="$STANZA" "$@"; }

if [ "$MODE" = "dry" ]; then
  for step in "stanza-create" "check" "--type=$TYPE backup" "info"; do
    echo "cd $COMPOSE_DIR && $COMPOSE exec -T --user postgres $DB_SERVICE pgbackrest --stanza=$STANZA $step"
  done
  exit 0
fi
if [ "$MODE" = "info" ]; then pgbr info; exit 0; fi

on_fail() {
  local rc=$?
  echo "[pitr] FAILED (exit $rc) $(date -u +%FT%TZ)" >&2
  ops_hook "${BACKUP_ON_FAILURE_CMD:-}"
  exit "$rc"
}
trap on_fail ERR

echo "[pitr] $(date -u +%FT%TZ) stanza-create (idempotent) + check"
pgbr stanza-create
pgbr check
echo "[pitr] $(date -u +%FT%TZ) $TYPE backup"
pgbr --type="$TYPE" backup
pgbr info
echo "[pitr] done $(date -u +%FT%TZ)"
