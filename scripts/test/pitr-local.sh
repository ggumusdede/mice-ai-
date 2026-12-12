#!/usr/bin/env bash
# Local end-to-end test of WAL archiving / PITR / backup verification / health checks WITHOUT Docker (docs/15 §6.2, §9).
# Throwaway PostgreSQL clusters (default ports 5544 live, 5545 restore) in a temp dir, the real pgBackRest, the real image
# entrypoint + config generator (docker/db/) and the real ops scripts; only `docker compose` is emulated
# (scripts/test/fake-compose.sh). Never touches the shared development cluster on 5432.
#
#   bash scripts/test/pitr-local.sh            # exit 0 ok, 77 skipped (no pgbackrest / PostgreSQL binaries), else failure
#   PITR_TEST_PORT=5544 PITR_TEST_KEEP=1 …     # keep the temp dir for inspection
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
PGBIN="${PGBIN:-$(ls -d /usr/lib/postgresql/16/bin 2>/dev/null || true)}"
command -v pgbackrest >/dev/null 2>&1 || { echo "SKIP: pgbackrest not installed"; exit 77; }
[ -x "${PGBIN:-}/initdb" ] || { echo "SKIP: PostgreSQL 16 server binaries not found"; exit 77; }
if [ "$(id -u)" = "0" ] && ! id postgres >/dev/null 2>&1; then echo "SKIP: running as root without a postgres user"; exit 77; fi

export FAKE_DB_PORT="${PITR_TEST_PORT:-5544}" FAKE_PITR_PORT="$(( ${PITR_TEST_PORT:-5544} + 1 ))"
FAKE_W="$(mktemp -d "${TMPDIR:-/tmp}/mice-pitr.XXXXXX")"; export FAKE_W
export PATH="$FAKE_W/shims:$PGBIN:$PATH"
FAKE="$HERE/fake-compose.sh"
export COMPOSE="bash $FAKE" DOCKER="bash $FAKE docker" COMPOSE_DIR="$FAKE_W/project" BACKUP_DIR="$FAKE_W/backups"
export HOME="$FAKE_W/home" BACKUP_ON_FAILURE_CMD="" PITR_RECOVERY_TIMEOUT=120
mkdir -p "$FAKE_W/shims" "$FAKE_W/project" "$FAKE_W/backups" "$FAKE_W/home" "$FAKE_W/repo" "$FAKE_W/volumes"
as_pg() { if [ "$(id -u)" = "0" ]; then runuser -u postgres -- "$@"; else "$@"; fi; }
mkdir -p "$FAKE_W/db"
if [ "$(id -u)" = "0" ]; then chown -R postgres "$FAKE_W/repo" "$FAKE_W/volumes" "$FAKE_W/db"; chmod 755 "$FAKE_W"; fi

cleanup() {
  for d in "$FAKE_W/db" "$FAKE_W"/volumes/*; do
    if [ -f "$d/postmaster.pid" ]; then as_pg "$PGBIN/pg_ctl" -D "$d" -m immediate -w stop >/dev/null 2>&1 || true; fi
  done
  if [ -n "${PITR_TEST_KEEP:-}" ]; then echo "kept $FAKE_W"; else rm -rf "$FAKE_W"; fi
}
trap cleanup EXIT
fail() { echo "FAIL: $*" >&2; for f in "$FAKE_W"/*.log; do echo "--- $f" >&2; tail -20 "$f" >&2; done; exit 1; }
ok() { echo "ok - $*"; }

# shims for the two binaries the image provides (gosu step-down, the official docker-entrypoint.sh)
# shellcheck disable=SC2016  # expanded inside the generated shims, not here
if [ "$(id -u)" = "0" ]; then STEP='runuser -u postgres -- env PGBACKREST_CONFIG="$PGBACKREST_CONFIG" PATH="$PATH"'; else STEP='env'; fi
cat > "$FAKE_W/shims/gosu" <<EOF
#!/usr/bin/env bash
shift
exec $STEP "\$@"
EOF
cat > "$FAKE_W/shims/docker-entrypoint.sh" <<EOF
#!/usr/bin/env bash
[ "\$1" = postgres ] || { echo "shim: only 'postgres'" >&2; exit 1; }
shift
exec $STEP postgres -D "\$PGDATA" -p "\$PITR_PG_PORT" -k "\$PITR_PG_SOCKET" -c listen_addresses=localhost "\$@"
EOF
chmod +x "$FAKE_W/shims/"*

dbsql() { bash "$FAKE" exec -T --user postgres db psql -X -v ON_ERROR_STOP=1 -At -d "${2:-mice}" -c "$1"; }

# ---------------------------------------------------------------- 1. live cluster with continuous archiving
as_pg "$PGBIN/initdb" -D "$FAKE_W/db" -U postgres --auth=trust -E UTF8 >/dev/null
bash "$FAKE" up -d db || fail "db did not start"
[ "$(dbsql "SHOW archive_mode" postgres)" = "on" ] || fail "archive_mode not on"
[ "$(dbsql "SHOW archive_timeout" postgres)" = "1min" ] || fail "archive_timeout not applied"
dbsql "SHOW archive_command" postgres | grep -q "pgbackrest --stanza=mice archive-push %p" || fail "archive_command"
grep -q '^archive-async=y' "$FAKE_W/conf-db/pgbackrest.conf" || fail "generated config"
ok "entrypoint started PostgreSQL with archive_mode=on, archive_timeout, pgbackrest archive_command"

dbsql "CREATE DATABASE mice" postgres >/dev/null
(cd "$ROOT" && MIGRATION_DATABASE_URL="postgres://postgres@localhost:$FAKE_DB_PORT/mice" npm run -s migrate:deploy -w apps/api >/dev/null) || fail "migrations"
dbsql "INSERT INTO tenants (name, slug) VALUES ('PITR probe', 'pitr-probe')" >/dev/null
ok "real migrations applied to the throwaway cluster"

# ---------------------------------------------------------------- 2. base backup through the real script
bash "$ROOT/scripts/pitr-backup.sh" full > "$FAKE_W/pitr-backup.log" 2>&1 || fail "pitr-backup.sh full"
grep -q "status: ok" "$FAKE_W/pitr-backup.log" || fail "no ok backup in pgbackrest info"
ok "scripts/pitr-backup.sh full: stanza-create + check + full backup"

base=$(dbsql "SELECT count(*) FROM audit_log")
dbsql "INSERT INTO audit_log (actor_type, entity, action) SELECT 'system', 'pitr_probe', 'batch1' FROM generate_series(1,100)" >/dev/null
sleep 1.2
T1="$(date -u '+%F %T')+00"
sleep 1.2
dbsql "INSERT INTO audit_log (actor_type, entity, action) SELECT 'system', 'pitr_probe', 'batch2' FROM generate_series(1,50)" >/dev/null
bash "$FAKE" exec -T --user postgres db pgbackrest --stanza=mice check >/dev/null || fail "pgbackrest check"
ok "150 audit rows in two batches, restore point T1=$T1 between them, WAL archived"

# ---------------------------------------------------------------- 3. health checks against the real cluster
export HEALTH_SKIP="api_ready worker tls backup_age backup_verify" HEALTH_DISK_PATHS="$FAKE_W"
out=$(bash "$ROOT/scripts/health-check.sh" --print) || true
echo "$out" | grep -qE 'OK +wal_archive' || fail "wal_archive not OK: $out"
echo "$out" | grep -qE 'OK +pitr_backup' || fail "pitr_backup not OK: $out"
echo "$out" | grep -qE '(OK|WARN|CRIT) +disk_pgdata +[0-9]+% free' || fail "disk_pgdata: $out"
# break archiving (config file gone → archive-push fails at once), produce WAL, expect CRIT
mv "$FAKE_W/conf-db/pgbackrest.conf" "$FAKE_W/conf-db/pgbackrest.conf.off"
dbsql "INSERT INTO audit_log (actor_type, entity, action) VALUES ('system','pitr_probe','break'); SELECT pg_switch_wal()" >/dev/null
for _ in $(seq 1 40); do
  [ "$(dbsql "SELECT coalesce(last_failed_time > coalesce(last_archived_time, 'epoch'), false) FROM pg_stat_archiver" postgres)" = "t" ] && break; sleep 0.5
done
out=$(bash "$ROOT/scripts/health-check.sh" --print) && fail "health-check exit 0 while archiving fails"
echo "$out" | grep -qE 'CRIT +wal_archive +archiving is failing' || fail "wal_archive failure not detected: $out"
mv "$FAKE_W/conf-db/pgbackrest.conf.off" "$FAKE_W/conf-db/pgbackrest.conf"
for _ in $(seq 1 60); do
  [ "$(dbsql "SELECT last_archived_time > last_failed_time FROM pg_stat_archiver" postgres)" = "t" ] && break; sleep 1
done
out=$(bash "$ROOT/scripts/health-check.sh" --print) || true
echo "$out" | grep -qE 'OK +wal_archive' || fail "wal_archive did not recover: $out"
ok "health-check: wal_archive OK → CRIT while archive_command fails → OK again; pitr_backup + disk_pgdata parsed"
# the 'break' row is after T1 and before 'latest'
total=$(dbsql "SELECT count(*) FROM audit_log")

# ---------------------------------------------------------------- 4. refusals
bash "$ROOT/scripts/pitr-restore.sh" '2026-12-11 14:30:00' >/dev/null 2>&1 && fail "timestamp without offset accepted"
bash "$ROOT/scripts/pitr-restore.sh" latest --volume mice_pgdata >/dev/null 2>&1 && fail "live volume accepted as target"
bash "$ROOT/scripts/pitr-restore.sh" latest --volume pgbackrest >/dev/null 2>&1 && fail "repository volume accepted as target"
bash "$FAKE" run --rm --no-deps -T db pitr-restore latest >/dev/null 2>&1 && fail "pitr-restore ran in the live container"
mkdir -p "$FAKE_W/volumes/busy" && touch "$FAKE_W/volumes/busy/x"
bash "$ROOT/scripts/pitr-restore.sh" latest --volume busy >/dev/null 2>&1 && fail "existing volume accepted"
PITR_RESTORE_VOLUME=busy bash "$FAKE" run --rm --no-deps -T pitr pitr-restore latest >/dev/null 2>&1 && fail "non-empty data dir accepted"
rm -rf "$FAKE_W/volumes/busy"
ok "refusals: no offset, live/repository volume, live container, existing volume, non-empty data directory"

# ---------------------------------------------------------------- 5. point-in-time restore next to the live cluster
bash "$ROOT/scripts/pitr-restore.sh" "$T1" --volume mice_pitr_t1 > "$FAKE_W/restore-t1.log" 2>&1 || fail "pitr-restore.sh T1 ($(tail -5 "$FAKE_W/restore-t1.log"))"
n=$(PITR_RESTORE_VOLUME=mice_pitr_t1 bash "$FAKE" exec -T --user postgres pitr psql -X -At -d mice -c "SELECT count(*) FROM audit_log")
[ "$n" = "$(( base + 100 ))" ] || fail "restore to T1: audit_log $n, expected $(( base + 100 ))"
[ "$(PITR_RESTORE_VOLUME=mice_pitr_t1 bash "$FAKE" exec -T --user postgres pitr psql -X -At -d postgres -c "SHOW archive_mode")" = "off" ] || fail "restored copy archives"
[ "$(dbsql "SELECT count(*) FROM audit_log")" = "$total" ] || fail "live database changed"
ok "pitr-restore.sh '$T1': restored copy has batch1 only ($n rows), archive_mode=off, live untouched"

bash "$ROOT/scripts/pitr-restore.sh" --export mice_pitr --volume mice_pitr_t1 > "$FAKE_W/export.log" 2>&1 || fail "export ($(tail -3 "$FAKE_W/export.log"))"
[ "$(dbsql "SELECT count(*) FROM audit_log" mice_pitr)" = "$(( base + 100 ))" ] || fail "exported database"
bash "$ROOT/scripts/pitr-restore.sh" --export mice_pitr --volume mice_pitr_t1 >/dev/null 2>&1 && fail "export over a non-empty database"
bash "$ROOT/scripts/pitr-restore.sh" --export mice --volume mice_pitr_t1 >/dev/null 2>&1 && fail "export over the live database"
bash "$ROOT/scripts/pitr-restore.sh" --cleanup --volume mice_pitr_t1 >/dev/null || fail "cleanup"
[ ! -d "$FAKE_W/volumes/mice_pitr_t1" ] || fail "volume not removed"
ok "--export into a NEW database of the live cluster (refuses live / non-empty), --cleanup"

# ---------------------------------------------------------------- 6. weekly verification (logical + PITR latest)
bash "$ROOT/scripts/backup-docker.sh" > "$FAKE_W/backup-docker.log" 2>&1 || fail "backup-docker.sh"
bash "$ROOT/scripts/backup-verify.sh" > "$FAKE_W/verify.log" 2>&1 || fail "backup-verify.sh ($(tail -8 "$FAKE_W/verify.log"))"
grep -q "logical=restored" "$FAKE_W/verify.log" || fail "logical restore not done"
grep -qE "^audit_log +$total +$total" "$FAKE_W/verify.log" || fail "latest PITR copy is not complete: $(grep audit_log "$FAKE_W/verify.log")"
[ -f "$FAKE_W/backups/.verify-last-ok" ] || fail "no .verify-last-ok"
[ ! -d "$FAKE_W/volumes/mice_pitr_verify" ] || fail "verify volume left behind"
[ -z "$(dbsql "SELECT 1 FROM pg_database WHERE datname = 'mice_verify'" postgres)" ] || fail "mice_verify left behind"
ok "backup-verify.sh: logical dump restored + PITR latest ($total audit rows) + sanity counts + cleanup"

echo "PITR LOCAL TEST OK"
