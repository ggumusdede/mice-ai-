#!/usr/bin/env bash
# TEST ONLY — a tiny stand-in for `docker compose` / `docker` so the real ops scripts (pitr-backup.sh, pitr-restore.sh,
# backup-verify.sh, backup-docker.sh, restore-docker.sh, health-check.sh) can run against local PostgreSQL clusters
# without a Docker daemon (scripts/test/pitr-local.sh). It runs the REAL image entrypoint (docker/db/db-entrypoint.sh) and
# config generator (docker/db/pgbackrest-conf.sh); only the container plumbing is emulated:
#   service db   → cluster $FAKE_W/db               port $FAKE_DB_PORT   (MICE_DB_MODE=live)
#   service pitr → cluster $FAKE_W/volumes/$PITR_RESTORE_VOLUME  port $FAKE_PITR_PORT (MICE_DB_MODE=restore)
#   /var/lib/pgbackrest → $FAKE_W/repo (shared repository)
# Supported: [--profile X] exec -T [--user U] SVC cmd… | run --rm --no-deps -T SVC args… | up -d [--no-deps] SVC |
#            ps -q --status running SVC | rm -sf SVC ;  invoked as `fake-compose.sh docker volume inspect|rm NAME`.
set -euo pipefail
: "${FAKE_W:?}" "${FAKE_DB_PORT:?}" "${FAKE_PITR_PORT:?}"
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
# shellcheck disable=SC2012
PGBIN="${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}"
export PATH="$FAKE_W/shims:$PGBIN:$PATH"

as_pg() { if [ "$(id -u)" = "0" ]; then runuser -u postgres -- "$@"; else "$@"; fi; }

svc_env() { # sets the per-service environment of the emulated container
  local svc="$1"
  export PITR_STANZA=mice PITR_ENABLED="${PITR_ENABLED:-1}" PITR_ARCHIVE_TIMEOUT=60 PITR_REPO_PATH="$FAKE_W/repo"
  export PITR_RETENTION_DAYS="${PITR_RETENTION_DAYS:-35}" MICE_PGBACKREST_CONF_BIN="$ROOT/docker/db/pgbackrest-conf.sh"
  case "$svc" in
    db) export MICE_DB_MODE=live PGDATA="$FAKE_W/db" PITR_PG_PORT="$FAKE_DB_PORT" ;;
    pitr) export MICE_DB_MODE=restore PGDATA="$FAKE_W/volumes/${PITR_RESTORE_VOLUME:-mice_pitr_restore}" PITR_PG_PORT="$FAKE_PITR_PORT" ;;
    *) echo "fake-compose: unknown service $svc" >&2; exit 1 ;;
  esac
  export PITR_PG_SOCKET="$FAKE_W/sock-$svc" PITR_SPOOL_PATH="$FAKE_W/spool-$svc" PITR_LOCK_PATH="$FAKE_W/lock-$svc"
  export MICE_PGBACKREST_CONF_DIR="$FAKE_W/conf-$svc" PGBACKREST_CONFIG="$FAKE_W/conf-$svc/pgbackrest.conf"
  export PGHOST="$PITR_PG_SOCKET" PGPORT="$PITR_PG_PORT" PGUSER=postgres
  mkdir -p "$PITR_PG_SOCKET" "$PITR_SPOOL_PATH" "$PITR_LOCK_PATH" "$MICE_PGBACKREST_CONF_DIR"
  if [ "$(id -u)" = "0" ]; then chown postgres "$PITR_PG_SOCKET" "$PITR_SPOOL_PATH" "$PITR_LOCK_PATH" "$MICE_PGBACKREST_CONF_DIR"; fi
}

running() { local pidf="$PGDATA/postmaster.pid"; [ -f "$pidf" ] && kill -0 "$(head -1 "$pidf")" 2>/dev/null; }

if [ "${1:-}" = "docker" ]; then
  shift
  [ "$1" = "volume" ] || { echo "fake docker: only 'volume' is emulated" >&2; exit 1; }
  case "$2" in
    inspect) [ -d "$FAKE_W/volumes/$3" ] ;;
    rm) rm -rf "${FAKE_W:?}/volumes/$3" ;;
    *) exit 1 ;;
  esac
  exit $?
fi

while [ "${1:-}" = "--profile" ]; do shift 2; done
sub="${1:?}"; shift
case "$sub" in
  exec)
    user=""
    while [[ "${1:-}" == -* ]]; do
      case "$1" in -T) shift ;; --user) user="$2"; shift 2 ;; *) echo "fake exec: $1?" >&2; exit 1 ;; esac
    done
    svc="$1"; shift
    svc_env "$svc"
    # in-container paths → emulated paths
    args=()
    for a in "$@"; do args+=("${a//\/var\/lib\/postgresql\/data/$PGDATA}"); done
    if [ "$(id -u)" = "0" ] && { [ "$user" = "postgres" ] || [ "${args[0]}" = "pgbackrest" ]; }; then
      exec runuser -u postgres -- env PGHOST="$PGHOST" PGPORT="$PGPORT" PGUSER=postgres PGBACKREST_CONFIG="$PGBACKREST_CONFIG" PATH="$PATH" "${args[@]}"
    fi
    exec "${args[@]}" ;;
  run)
    while [[ "${1:-}" == -* ]]; do shift; done
    svc="$1"; shift
    svc_env "$svc"
    mkdir -p "$PGDATA"   # compose creates the (empty) named volume
    exec bash "$ROOT/docker/db/db-entrypoint.sh" "$@" ;;
  up)
    while [[ "${1:-}" == -* ]]; do shift; done
    svc="$1"; svc_env "$svc"
    running && exit 0
    nohup bash "$ROOT/docker/db/db-entrypoint.sh" postgres > "$FAKE_W/$svc.log" 2>&1 &
    for _ in $(seq 1 60); do pg_isready -q -h "$PGHOST" -p "$PGPORT" && exit 0; sleep 0.5; done
    echo "fake up: $svc did not start" >&2; cat "$FAKE_W/$svc.log" >&2; exit 1 ;;
  ps)
    svc="${*: -1}"; svc_env "$svc"
    if running; then head -1 "$PGDATA/postmaster.pid"; fi ;;
  rm)
    svc="${*: -1}"; svc_env "$svc"
    if running; then as_pg pg_ctl -D "$PGDATA" -m fast -w stop >/dev/null; fi ;;
  *) echo "fake-compose: '$sub' not emulated" >&2; exit 1 ;;
esac
