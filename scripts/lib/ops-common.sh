# shellcheck shell=bash
# Shared helpers of the ops scripts (pitr-backup.sh, pitr-restore.sh, backup-verify.sh, health-check.sh). Sourced, not run.
#   ops_load_env 'REGEX'   export matching KEY=VALUE lines of $COMPOSE_DIR/.env that are not already set in the environment
#                          (the application secrets are NOT exported to child processes)
#   dc …                   docker compose in $COMPOSE_DIR
#   ops_hook CMD           run a hook command line (BACKUP_ON_FAILURE_CMD, ALERT_CMD) from $COMPOSE_DIR, never fatal
#   ops_sanity_sql         SQL printing "table<TAB>count" for the core tables (+ newest audit_log entry)

COMPOSE_DIR="${COMPOSE_DIR:-.}"
COMPOSE="${COMPOSE:-docker compose}"
DB_SERVICE="${DB_SERVICE:-db}"
COMPOSE_PROJECT="${COMPOSE_PROJECT:-mice}"
DOCKER="${DOCKER:-docker}"

ops_load_env() {
  local re="$1" k v
  [ -f "$COMPOSE_DIR/.env" ] || return 0
  while IFS= read -r line; do
    k="${line%%=*}"; v="${line#*=}"
    [[ "$k" =~ ^($re)$ ]] || continue
    [ -n "${!k:-}" ] && continue
    # strip one pair of surrounding quotes (compose accepts KEY="value")
    if [[ "$v" =~ ^\"(.*)\"$ ]] || [[ "$v" =~ ^\'(.*)\'$ ]]; then v="${BASH_REMATCH[1]}"; fi
    export "$k=$v"
  done < <(grep -E '^[A-Z][A-Z0-9_]*=' "$COMPOSE_DIR/.env" || true)
}

# shellcheck disable=SC2086  # COMPOSE is a command line ("docker compose")
dc() { (cd "$COMPOSE_DIR" && $COMPOSE "$@"); }

ops_hook() {
  [ -n "${1:-}" ] || return 0
  (cd "$COMPOSE_DIR" && bash -c "$1") || echo "[ops] hook failed: $1" >&2
}

# newest logical dump (mice-<UTC stamp>.dump.gz[.gpg]) in a directory by its UTC name stamp; empty when none
ops_newest_dump() {
  local f b newest=""
  for f in "$1"/mice-*.dump.gz "$1"/mice-*.dump.gz.gpg; do
    b="${f##*/}"
    [[ "$b" =~ ^mice-[0-9]{8}T[0-9]{6}Z\.dump\.gz(\.gpg)?$ ]] || continue
    if [ -z "$newest" ] || [[ "$b" > "$newest" ]]; then newest="$b"; fi
  done
  printf '%s' "$newest"
}

ops_true() { case "${1:-}" in 1|true|yes|on) return 0 ;; *) return 1 ;; esac; }

# core tables: tenants / users / projects / audit_log (+ schema_migrations); counts only ever grow (no DELETE, invariant 3)
ops_sanity_sql() {
  cat <<'SQL'
SELECT 'tenants' AS t, count(*)::text FROM tenants
UNION ALL SELECT 'users', count(*)::text FROM users
UNION ALL SELECT 'projects', count(*)::text FROM projects
UNION ALL SELECT 'audit_log', count(*)::text FROM audit_log
UNION ALL SELECT 'schema_migrations', count(*)::text FROM schema_migrations
UNION ALL SELECT 'audit_log_newest', coalesce(to_char(max(at) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), '-') FROM audit_log
SQL
}

# compare "table<TAB>count" lines: restored ($1) vs live ($2, may be empty). Fails when a core table is missing / empty
# tenants, or the restored copy has MORE rows than live (impossible without DELETE — wrong database?).
ops_sanity_check() {
  local restored="$1" live="${2:-}" t n ln rc=0
  for t in tenants users projects audit_log schema_migrations; do
    n=$(printf '%s\n' "$restored" | awk -F'\t' -v t="$t" '$1==t{print $2}')
    if ! [[ "$n" =~ ^[0-9]+$ ]]; then echo "[sanity] $t: missing in the restored copy" >&2; rc=1; continue; fi
    if [ "$t" = "tenants" ] || [ "$t" = "schema_migrations" ]; then
      [ "$n" -ge 1 ] || { echo "[sanity] $t: 0 rows" >&2; rc=1; }
    fi
    if [ -n "$live" ]; then
      ln=$(printf '%s\n' "$live" | awk -F'\t' -v t="$t" '$1==t{print $2}')
      if [[ "$ln" =~ ^[0-9]+$ ]] && [ "$n" -gt "$ln" ]; then echo "[sanity] $t: restored $n > live $ln" >&2; rc=1; fi
    fi
  done
  return "$rc"
}
