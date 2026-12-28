#!/usr/bin/env bash
# Weekly backup verification (docs/15 §6.2): proves the backups can actually be restored, without touching the live data.
#
#   1. logical dump  newest $BACKUP_DIR/mice-*.dump.gz[.gpg]: SHA-256 check; if it can be decrypted here (no .gpg, or the
#                    GPG private key is on this machine) → scripts/restore-docker.sh into the scratch database mice_verify
#                    of the live cluster → sanity row counts vs live → DROP mice_verify. With the private key OFF the server
#                    (recommended) only the checksum is verified here; the full logical restore stays the monthly manual test.
#   2. PITR          `pgbackrest verify` (repository checksums) → scripts/pitr-restore.sh latest into the scratch volume
#                    mice_pitr_verify (separate container, archive_mode=off) → sanity row counts vs live → cleanup.
#   Success writes $BACKUP_DIR/.verify-last-ok (health-check.sh warns when it gets old). Failure → exit ≠ 0 +
#   BACKUP_ON_FAILURE_CMD.
#
#   cd /opt/mice && scripts/backup-verify.sh [--logical-only | --pitr-only]
#   cron (weekly, Monday 04:40 — after the Sunday base backup):
#   40 4 * * 1 cd /opt/mice && scripts/backup-verify.sh >> /var/log/mice-backup-verify.log 2>&1
#
# Sanity: tables tenants / users / projects / audit_log / schema_migrations must exist, tenants ≥ 1, and no restored
# count may exceed the live count (records are never deleted — invariant 3 — so a backup can only have fewer rows).
set -euo pipefail
# shellcheck source=scripts/lib/ops-common.sh
. "$(dirname "$0")/lib/ops-common.sh"
SCRIPTS="$(cd "$(dirname "$0")" && pwd)"
ops_load_env 'BACKUP_DIR|BACKUP_ON_FAILURE_CMD|POSTGRES_DB|PITR_ENABLED|PITR_STANZA'
DIR="${BACKUP_DIR:-/var/backups/mice}"
LIVE_DB="${POSTGRES_DB:-mice}"
SCRATCH_DB=mice_verify
SCRATCH_VOL=mice_pitr_verify
DO_LOGICAL=1 DO_PITR=1
case "${1:-}" in
  --logical-only) DO_PITR=0 ;;
  --pitr-only) DO_LOGICAL=0 ;;
  -h|--help) sed -n '2,19p' "$0"; exit 0 ;;
  "") ;;
  *) echo "unknown argument: $1" >&2; exit 2 ;;
esac
ops_true "${PITR_ENABLED:-1}" || DO_PITR=0

say() { echo "[verify] $*"; }
psql_live() { dc exec -T --user postgres "$DB_SERVICE" psql -X -v ON_ERROR_STOP=1 -At -F $'\t' "$@"; }
SUMMARY=()
cleanup_logical() { psql_live -d postgres -c "DROP DATABASE IF EXISTS $SCRATCH_DB" >/dev/null 2>&1 || true; }
on_fail() {
  local rc=$?
  echo "[verify] FAILED (exit $rc) $(date -u +%FT%TZ)" >&2
  [ "$DO_LOGICAL" = 1 ] && cleanup_logical
  if [ "$DO_PITR" = 1 ]; then "$SCRIPTS/pitr-restore.sh" --cleanup --volume "$SCRATCH_VOL" >/dev/null 2>&1 || true; fi
  ops_hook "${BACKUP_ON_FAILURE_CMD:-}"
  exit "$rc"
}
trap on_fail ERR

say "start $(date -u +%FT%TZ)"
LIVE=$(psql_live -d "$LIVE_DB" -c "$(ops_sanity_sql)")

if [ "$DO_LOGICAL" = 1 ]; then
  newest=$(ops_newest_dump "$DIR")
  [ -n "$newest" ] || { echo "[verify] no logical backup in $DIR" >&2; false; }
  file="$DIR/$newest"
  (cd "$DIR" && sha256sum -c --quiet "$newest.sha256")
  say "logical: $newest checksum ok"
  if [[ "$newest" == *.gpg ]] && [ -z "$(gpg --batch --list-secret-keys 2>/dev/null)" ]; then
    say "logical: GPG private key is not on this machine (by design) — checksum only; full restore = monthly manual test"
    SUMMARY+=("logical=checksum-only:$newest")
  else
    cleanup_logical
    COMPOSE_DIR="$COMPOSE_DIR" "$SCRIPTS/restore-docker.sh" "$file" "$SCRATCH_DB"
    restored=$(psql_live -d "$SCRATCH_DB" -c "$(ops_sanity_sql)")
    printf '%s\n' "$restored" | sed 's/^/[verify] logical  /'
    ops_sanity_check "$restored" "$LIVE"
    cleanup_logical
    SUMMARY+=("logical=restored:$newest")
  fi
fi

if [ "$DO_PITR" = 1 ]; then
  STANZA="${PITR_STANZA:-mice}"
  say "pitr: pgbackrest verify"
  dc exec -T --user postgres "$DB_SERVICE" pgbackrest --stanza="$STANZA" verify
  "$SCRIPTS/pitr-restore.sh" --cleanup --volume "$SCRATCH_VOL" >/dev/null 2>&1 || true
  "$SCRIPTS/pitr-restore.sh" latest --volume "$SCRATCH_VOL"
  "$SCRIPTS/pitr-restore.sh" --cleanup --volume "$SCRATCH_VOL"
  SUMMARY+=("pitr=restored-latest")
fi

mkdir -p "$DIR"
printf '%s %s\n' "$(date -u +%FT%TZ)" "${SUMMARY[*]:-nothing}" > "$DIR/.verify-last-ok"
say "ok ${SUMMARY[*]:-nothing} $(date -u +%FT%TZ)"
