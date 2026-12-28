#!/usr/bin/env bash
# Restore a scripts/backup-docker.sh archive into a NEW database inside the `db` container (next to the live one, never
# over it). Monthly restore test (docs/15 §6.2):
#
#   cd /opt/mice && scripts/restore-docker.sh /var/backups/mice/mice-20270101T021500Z.dump.gz.gpg [mice_restore]
#   docker compose run --rm -e MIGRATION_DATABASE_URL="postgres://postgres:${POSTGRES_PASSWORD}@db:5432/mice_restore" migrate
#   docker compose exec db psql -U postgres -d mice_restore -c "SELECT count(*) FROM projects"
#   docker compose exec db psql -U postgres -c "DROP DATABASE mice_restore"
#
# Steps: verify SHA-256 → decrypt (.gpg, needs the private key on the machine doing the test) → create the target database
# (must not exist or be empty) → create role mice_app if missing (roles are cluster-wide) → pg_restore as the owner role.
# Environment: COMPOSE_DIR=. COMPOSE="docker compose" DB_SERVICE=db POSTGRES_USER=postgres POSTGRES_DB=mice (the live DB:
# refused as a target).
set -euo pipefail
FILE="${1:?usage: restore-docker.sh <mice-…dump.gz[.gpg]> [target-db]}"
TARGET="${2:-mice_restore}"
COMPOSE_DIR="${COMPOSE_DIR:-.}"
COMPOSE="${COMPOSE:-docker compose}"
DB_SERVICE="${DB_SERVICE:-db}"
PGUSER_="${POSTGRES_USER:-postgres}"
LIVE="${POSTGRES_DB:-mice}"
dc() { (cd "$COMPOSE_DIR" && $COMPOSE "$@"); }

[[ "$TARGET" =~ ^[a-z_][a-z0-9_]{0,62}$ ]] || { echo "invalid target database name: $TARGET" >&2; exit 2; }
[ "$TARGET" != "$LIVE" ] || { echo "refusing to restore over the live database '$LIVE' — restore next to it, verify, then switch" >&2; exit 2; }
[ -f "$FILE" ] || { echo "no such file: $FILE" >&2; exit 2; }
if [ -f "$FILE.sha256" ]; then (cd "$(dirname "$FILE")" && sha256sum -c "$(basename "$FILE").sha256"); else echo "[restore] WARNING: no checksum file" >&2; fi

TMP=""
cleanup() { [ -z "$TMP" ] || rm -f "$TMP"; }   # (no `[ -n ] &&`: a false last command would make the EXIT status 1)
trap cleanup EXIT
SRC="$FILE"
if [[ "$FILE" == *.gpg ]]; then
  TMP="$(mktemp)"
  gpg --batch --yes --decrypt --output "$TMP" "$FILE"
  SRC="$TMP"
fi
gzip -t "$SRC"

exists=$(dc exec -T "$DB_SERVICE" psql -U "$PGUSER_" -d postgres -Atc "SELECT 1 FROM pg_database WHERE datname = '$TARGET'")
if [ "$exists" = "1" ]; then
  n=$(dc exec -T "$DB_SERVICE" psql -U "$PGUSER_" -d "$TARGET" -Atc "SELECT count(*) FROM pg_tables WHERE schemaname = 'public'")
  [ "$n" = "0" ] || { echo "target database $TARGET is not empty ($n tables) — refusing" >&2; exit 1; }
else
  dc exec -T "$DB_SERVICE" psql -U "$PGUSER_" -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE $TARGET"
fi
dc exec -T "$DB_SERVICE" psql -U "$PGUSER_" -d "$TARGET" -v ON_ERROR_STOP=1 -c "DO \$\$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mice_app') THEN
  CREATE ROLE mice_app LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE; END IF; END \$\$;"
echo "[restore] restoring $FILE → $TARGET"
gunzip -c "$SRC" | dc exec -T "$DB_SERVICE" pg_restore --exit-on-error --no-owner -U "$PGUSER_" -d "$TARGET"
echo "[restore] done. Next: docker compose run --rm -e MIGRATION_DATABASE_URL=\"postgres://postgres:\${POSTGRES_PASSWORD}@db:5432/$TARGET\" migrate"
