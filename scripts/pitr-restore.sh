#!/usr/bin/env bash
# Point-in-time restore (pgBackRest) into a NEW container + volume NEXT TO the live database — never over it
# (docs/15 §6.2, same spirit as restore-docker.sh). The live `db` container keeps running.
#
#   cd /opt/mice
#   scripts/pitr-restore.sh '2026-12-11 14:30:00+03'      # restore to that moment (explicit UTC offset required)
#   scripts/pitr-restore.sh latest                         # end of the archived WAL (newest possible state)
#        [--volume mice_pitr_restore] [--repo 1|2]         # scratch volume name; repo 2 = the off-site bucket
#     → volume <name> + container of the compose service `pitr` (profile pitr, no published port, archive_mode=off);
#       waits for recovery + promotion, prints row counts and the newest audit_log entry, next to the live counts.
#   scripts/pitr-restore.sh --export mice_pitr             # copy the restored DB into a NEW database of the live cluster
#                                                          # (pg_dump | pg_restore; refuses 'mice' or a non-empty target)
#   scripts/pitr-restore.sh --cleanup [--volume NAME]      # stop/remove the pitr container and delete its volume
#   scripts/pitr-restore.sh --dry-run <target> …           # print the plan only
#
# Refuses: the live volume (<project>_pgdata) or the repository volume as the target, an existing target volume, a
# running pitr container, a timestamp without offset. Environment: COMPOSE_DIR=. COMPOSE="docker compose"
# COMPOSE_PROJECT=mice DB_SERVICE=db POSTGRES_DB=mice PITR_RECOVERY_TIMEOUT=3600 (s)
set -euo pipefail
# shellcheck source=scripts/lib/ops-common.sh
. "$(dirname "$0")/lib/ops-common.sh"
ops_load_env 'POSTGRES_DB|PITR_ENABLED|PITR_STANZA|PITR_REPO'

ACTION=restore TARGET="" VOL="mice_pitr_restore" REPO="" DRY="" EXPORT_DB=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --volume) VOL="${2:?--volume NAME}"; shift ;;
    --repo) REPO="${2:?--repo 1|2}"; shift ;;
    --export) ACTION="export"; EXPORT_DB="${2:?--export DBNAME}"; shift ;;
    --cleanup) ACTION=cleanup ;;
    --dry-run) DRY=1 ;;
    -h|--help) sed -n '2,20p' "$0"; exit 0 ;;
    -*) echo "unknown option: $1" >&2; exit 2 ;;
    *) [ -z "$TARGET" ] || { echo "one target only" >&2; exit 2; }; TARGET="$1" ;;
  esac
  shift
done
LIVE_DB="${POSTGRES_DB:-mice}"
PCOMPOSE=(--profile pitr)
export PITR_RESTORE_VOLUME="$VOL"

die() { echo "[pitr-restore] $*" >&2; exit 2; }
[[ "$VOL" =~ ^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,62}$ ]] || die "invalid volume name: $VOL"
case "$VOL" in
  pgdata|"${COMPOSE_PROJECT}_pgdata"|pgbackrest|"${COMPOSE_PROJECT}_pgbackrest"|"${PITR_REPO:-}")
    die "refusing to use '$VOL': that is the live data / backup repository volume" ;;
esac
[ -z "$REPO" ] || [[ "$REPO" =~ ^[12]$ ]] || die "--repo must be 1 or 2"

say() { echo "[pitr-restore] $*"; }
step() {
  if [ -z "$DRY" ]; then "$@"; return; fi
  if [ "$1" = dc ]; then shift; printf '+ cd %q && %s ' "$COMPOSE_DIR" "$COMPOSE"; else printf '+ '; fi
  printf '%q ' "$@"; echo
}
psql_pitr() { dc "${PCOMPOSE[@]}" exec -T --user postgres pitr psql -X -v ON_ERROR_STOP=1 -At -F $'\t' "$@"; }
psql_live() { dc exec -T --user postgres "$DB_SERVICE" psql -X -v ON_ERROR_STOP=1 -At -F $'\t' "$@"; }
pitr_running() { [ -n "$(dc "${PCOMPOSE[@]}" ps -q --status running pitr 2>/dev/null)" ]; }

case "$ACTION" in
  cleanup)
    say "removing the pitr container and volume $VOL"
    step dc "${PCOMPOSE[@]}" rm -sf pitr
    # shellcheck disable=SC2086  # DOCKER is a command line
    if [ -n "$DRY" ] || $DOCKER volume inspect "$VOL" >/dev/null 2>&1; then step $DOCKER volume rm "$VOL"; fi
    exit 0 ;;
  export)
    [[ "$EXPORT_DB" =~ ^[a-z_][a-z0-9_]{0,62}$ ]] || die "invalid database name: $EXPORT_DB"
    [ "$EXPORT_DB" != "$LIVE_DB" ] || die "refusing to export over the live database '$LIVE_DB'"
    [ -n "$DRY" ] || pitr_running || die "the pitr container is not running — restore first"
    if [ -z "$DRY" ]; then
      exists=$(psql_live -d postgres -c "SELECT 1 FROM pg_database WHERE datname = '$EXPORT_DB'")
      if [ "$exists" = "1" ]; then
        n=$(psql_live -d "$EXPORT_DB" -c "SELECT count(*) FROM pg_tables WHERE schemaname = 'public'")
        [ "$n" = "0" ] || die "target database $EXPORT_DB is not empty ($n tables) — refusing"
      else
        psql_live -d postgres -c "CREATE DATABASE $EXPORT_DB" >/dev/null
      fi
    fi
    say "copying the restored '$LIVE_DB' → live cluster database '$EXPORT_DB'"
    if [ -n "$DRY" ]; then
      echo "+ $COMPOSE --profile pitr exec -T pitr pg_dump -U postgres -d $LIVE_DB --format=custom --no-owner | $COMPOSE exec -T $DB_SERVICE pg_restore --exit-on-error --no-owner -U postgres -d $EXPORT_DB"
      exit 0
    fi
    dc "${PCOMPOSE[@]}" exec -T --user postgres pitr pg_dump -U postgres -d "$LIVE_DB" --format=custom --no-owner \
      | dc exec -T --user postgres "$DB_SERVICE" pg_restore --exit-on-error --no-owner -U postgres -d "$EXPORT_DB"
    say "done. Next: docker compose run --rm -e MIGRATION_DATABASE_URL=\"postgres://postgres:\${POSTGRES_PASSWORD}@db:5432/$EXPORT_DB\" migrate"
    say "then verify and, only after a decision, point DATABASE_URL at $EXPORT_DB (docs/15 §7 rollback)."
    exit 0 ;;
esac

# ---- restore
[ -n "$TARGET" ] || die "usage: pitr-restore.sh <'YYYY-mm-dd HH:MM:SS+03' | latest> [--volume NAME] [--repo 1|2]"
if [ "$TARGET" != "latest" ] && ! [[ "$TARGET" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}[\ T][0-9]{2}:[0-9]{2}(:[0-9]{2})?([+-][0-9]{2}(:?[0-9]{2})?|Z)$ ]]; then
  die "target must be 'latest' or a timestamp WITH offset, e.g. '2026-12-11 14:30:00+03' (got '$TARGET')"
fi
ops_true "${PITR_ENABLED:-1}" || die "PITR_ENABLED is off — there is no WAL archive to restore from"
if [ -z "$DRY" ]; then
  ! pitr_running || die "a pitr container is already running — inspect it or run --cleanup first"
  # shellcheck disable=SC2086
  ! $DOCKER volume inspect "$VOL" >/dev/null 2>&1 || die "volume $VOL already exists — run '$0 --cleanup --volume $VOL' first"
fi

restore_args=(pitr-restore "$TARGET")
[ -z "$REPO" ] || restore_args+=(--repo "$REPO")
START=$(date +%s)
say "restoring to '$TARGET' into the new volume $VOL (live database untouched)"
step dc "${PCOMPOSE[@]}" run --rm --no-deps -T pitr "${restore_args[@]}"
say "starting the restored copy (service pitr, archive_mode=off, no published port)"
step dc "${PCOMPOSE[@]}" up -d --no-deps pitr
if [ -n "$DRY" ]; then
  echo "+ wait until pg_is_in_recovery() = false; print sanity counts (pitr vs live)"
  exit 0
fi

deadline=$(( $(date +%s) + ${PITR_RECOVERY_TIMEOUT:-3600} ))
while :; do
  state=$(psql_pitr -d postgres -c "SELECT pg_is_in_recovery()" 2>/dev/null || true)
  [ "$state" = "f" ] && break
  [ "$(date +%s)" -lt "$deadline" ] || die "recovery did not finish in ${PITR_RECOVERY_TIMEOUT:-3600}s — see: docker compose --profile pitr logs pitr"
  sleep 5
done
say "recovered + promoted in $(( $(date +%s) - START ))s"

restored=$(psql_pitr -d "$LIVE_DB" -c "$(ops_sanity_sql)")
live=$(psql_live -d "$LIVE_DB" -c "$(ops_sanity_sql)" 2>/dev/null || true)
printf '%-20s %12s %12s\n' table restored live
while IFS=$'\t' read -r t n; do
  printf '%-20s %12s %12s\n' "$t" "$n" "$(printf '%s\n' "$live" | awk -F'\t' -v t="$t" '$1==t{print $2}')"
done <<<"$restored"
ops_sanity_check "$restored" "$live" || die "sanity check failed"
say "ok. Inspect: docker compose --profile pitr exec pitr psql -U postgres -d $LIVE_DB"
say "copy into the live cluster as a NEW database: $0 --export mice_pitr   |   remove: $0 --cleanup --volume $VOL"
