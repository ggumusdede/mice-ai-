#!/usr/bin/env bash
# Entrypoint of the mice-db image (PostgreSQL 16 + pgBackRest), wraps the official docker-entrypoint.sh.
#
#   postgres …            (default) start the server. MICE_DB_MODE=live (the `db` service) with PITR_ENABLED=1 adds
#                         continuous WAL archiving: wal_level=replica, archive_mode=on,
#                         archive_command='pgbackrest --stanza=mice archive-push %p', archive_timeout=PITR_ARCHIVE_TIMEOUT
#                         (300 s → RPO ≤ 5 min). MICE_DB_MODE=restore (the `pitr` service) starts a restored copy with
#                         archive_mode=off and refuses an empty data directory (never initdb's a blank cluster there).
#   pitr-restore <target> [--repo N]
#                         only in MICE_DB_MODE=restore, only into an EMPTY data directory: pgBackRest restore of the stanza
#                         to <target> = 'latest' (end of the archived WAL) or a timestamp with an explicit UTC offset
#                         ('2026-12-11 14:30:00+03'); the cluster promotes itself when it reaches the target.
#   pgbackrest …          run pgbackrest as the postgres user (config written by this entrypoint)
#   anything else         handed to docker-entrypoint.sh unchanged
#
# MICE_DB_ENTRYPOINT_DRY=1 prints the final command instead of running it (tests); MICE_PGBACKREST_CONF_DIR overrides
# /etc/pgbackrest (tests).
set -euo pipefail

MODE="${MICE_DB_MODE:-live}"
PITR_ENABLED="${PITR_ENABLED:-1}"
STANZA="${PITR_STANZA:-mice}"
TIMEOUT="${PITR_ARCHIVE_TIMEOUT:-300}"
CONF_DIR="${MICE_PGBACKREST_CONF_DIR:-/etc/pgbackrest}"
PGDATA="${PGDATA:-/var/lib/postgresql/data}"
REPO="${PITR_REPO_PATH:-/var/lib/pgbackrest}"
DRY="${MICE_DB_ENTRYPOINT_DRY:-}"
CONF_BIN="${MICE_PGBACKREST_CONF_BIN:-mice-pgbackrest-conf}"
export PGDATA

die() { echo "mice-db-entrypoint: $*" >&2; exit 2; }
run() { if [ -n "$DRY" ]; then printf '%q ' "$@"; echo; exit 0; else exec "$@"; fi; }
as_postgres() { if [ "$(id -u)" = "0" ] && [ -z "$DRY" ]; then run gosu postgres "$@"; else run "$@"; fi; }
enabled() { case "$PITR_ENABLED" in 1|true|yes|on) return 0 ;; *) return 1 ;; esac; }

case "$MODE" in live|restore) ;; *) die "MICE_DB_MODE must be live or restore" ;; esac
case "$TIMEOUT" in ''|*[!0-9]*) die "PITR_ARCHIVE_TIMEOUT must be seconds" ;; esac
[ "$TIMEOUT" -ge 60 ] || die "PITR_ARCHIVE_TIMEOUT below 60 s floods the repository with WAL segments"

# pgBackRest config + directory ownership (bind-mounted host directories arrive root-owned)
if enabled || [ "$MODE" = "restore" ]; then
  if [ -z "$DRY" ]; then
    mkdir -p "$CONF_DIR"
    (umask 077; "$CONF_BIN" > "$CONF_DIR/pgbackrest.conf.tmp")
    mv "$CONF_DIR/pgbackrest.conf.tmp" "$CONF_DIR/pgbackrest.conf"
    if [ "$(id -u)" = "0" ]; then
      chown postgres:postgres "$CONF_DIR/pgbackrest.conf"
      # the restore container mounts the repository read-only: ownership is left alone there
      if [ "$MODE" = "live" ] && [ -d "$REPO" ]; then chown postgres:postgres "$REPO" && chmod 750 "$REPO"; fi
      mkdir -p "${PITR_SPOOL_PATH:-/var/spool/pgbackrest}" && chown postgres:postgres "${PITR_SPOOL_PATH:-/var/spool/pgbackrest}"
    fi
  fi
fi

valid_target() {
  [ "$1" = "latest" ] && return 0
  [[ "$1" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}[\ T][0-9]{2}:[0-9]{2}(:[0-9]{2})?([+-][0-9]{2}(:?[0-9]{2})?|Z)$ ]]
}

cmd="${1:-postgres}"
[ "$#" -gt 0 ] && shift
case "$cmd" in
  postgres)
    extra=()
    if [ "$MODE" = "restore" ]; then
      [ -f "$PGDATA/PG_VERSION" ] || die "restore mode: $PGDATA is empty — run 'pitr-restore <target>' first (scripts/pitr-restore.sh)"
      extra=(-c archive_mode=off)
    elif enabled; then
      extra=(-c wal_level=replica -c archive_mode=on -c "archive_command=pgbackrest --stanza=$STANZA archive-push %p"
             -c "archive_timeout=$TIMEOUT")
    fi
    run docker-entrypoint.sh postgres "$@" "${extra[@]}" ;;
  pitr-restore)
    [ "$MODE" = "restore" ] || die "pitr-restore runs only in the separate restore container (MICE_DB_MODE=restore), never over the live database"
    target="${1:?usage: pitr-restore <latest|YYYY-mm-dd HH:MM[:SS]+03> [--repo N]}"; shift
    valid_target "$target" || die "target must be 'latest' or a timestamp with an explicit offset, e.g. '2026-12-11 14:30:00+03' (got '$target')"
    repo=()
    if [ "${1:-}" = "--repo" ]; then
      case "${2:-}" in 1|2) repo=(--repo="$2") ;; *) die "--repo must be 1 (local) or 2 (off-site)" ;; esac
    fi
    if [ -z "$DRY" ]; then
      [ ! -f "$PGDATA/PG_VERSION" ] || die "$PGDATA already holds a cluster — refusing to overwrite (use a new volume)"
      [ -z "$(ls -A "$PGDATA" 2>/dev/null)" ] || die "$PGDATA is not empty — refusing to overwrite"
      if [ "$(id -u)" = "0" ]; then mkdir -p "$PGDATA" && chown postgres:postgres "$PGDATA" && chmod 700 "$PGDATA"; fi
    fi
    args=(pgbackrest --stanza="$STANZA" --pg1-path="$PGDATA" "${repo[@]}" --archive-mode=off --log-level-console=info)
    if [ "$target" = "latest" ]; then
      args+=(--type=default restore)
    else
      args+=(--type=time "--target=$target" --target-action=promote restore)
    fi
    as_postgres "${args[@]}" ;;
  pgbackrest)
    as_postgres pgbackrest "$@" ;;
  *)
    run docker-entrypoint.sh "$cmd" "$@" ;;
esac
