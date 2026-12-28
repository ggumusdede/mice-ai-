#!/usr/bin/env bash
# Docker deployment backup (pilot, docs/15 §6.2): pg_dump runs INSIDE the `db` container (no published port, no host
# pg_dump needed) → gzip → optional GPG → SHA-256 checksum → retention (daily N days + one backup per month kept M months)
# → optional off-site copy hook. Exit code ≠ 0 on any failure (cron mails it; BACKUP_ON_FAILURE_CMD can alert).
#
#   cd /opt/mice && scripts/backup-docker.sh                 # run from the compose project directory (or set COMPOSE_DIR)
#   cron (deploy user, 02:15 every night):
#   15 2 * * * cd /opt/mice && BACKUP_GPG_RECIPIENT=yedek@acenta.com scripts/backup-docker.sh >> /var/log/mice-backup.log 2>&1
#
# Environment (all optional; the script also reads COMPOSE_DIR/.env for BACKUP_* values):
#   BACKUP_DIR=/var/backups/mice        target directory on the host (created 0700)
#   BACKUP_DAILY_DAYS=35                keep every backup younger than this many days
#   BACKUP_MONTHLY_MONTHS=12            additionally keep the FIRST backup of each month for this many months
#   BACKUP_GPG_RECIPIENT=               encrypt to this public key (keep the private key OFF the server)
#   BACKUP_OFFSITE_CMD=                 run after a successful backup, e.g.
#                                         rclone copy "$BACKUP_DIR" remote:mice-yedek --include 'mice-*'
#                                         aws s3 cp "$BACKUP_FILE" s3://bucket/mice/ && aws s3 cp "$BACKUP_FILE.sha256" s3://bucket/mice/
#                                       ($BACKUP_FILE and $BACKUP_DIR are exported; not required — documented hook only)
#   BACKUP_ON_FAILURE_CMD=              run when the backup fails (e.g. a curl to an alerting webhook)
#   COMPOSE_DIR=.  COMPOSE="docker compose"  DB_SERVICE=db  POSTGRES_DB=mice  POSTGRES_USER=postgres
#
# Pure / test modes (no Docker needed):
#   scripts/backup-docker.sh --list-expired [DIR]   print the files retention would delete (BACKUP_NOW=YYYY-mm-ddTHH:MM:SSZ to pin the clock)
#   scripts/backup-docker.sh --dry-run              print the commands without running them
# Restore: scripts/restore-docker.sh <file>  (next to the live DB, never over it).
set -euo pipefail

MODE="backup"
case "${1:-}" in
  --list-expired) MODE="list"; shift ;;
  --dry-run) MODE="dry"; shift ;;
  -h|--help) sed -n '2,27p' "$0"; exit 0 ;;
  "") ;;
  *) echo "unknown argument: $1" >&2; exit 2 ;;
esac

COMPOSE_DIR="${COMPOSE_DIR:-.}"
# BACKUP_* / POSTGRES_DB from the compose .env (without exporting the application secrets to child processes)
if [ -f "$COMPOSE_DIR/.env" ]; then
  while IFS='=' read -r k v; do
    case "$k" in BACKUP_*|POSTGRES_DB|POSTGRES_USER) [ -z "${!k:-}" ] && export "$k=$v" ;; esac
  done < <(grep -E '^(BACKUP_[A-Z_]+|POSTGRES_DB|POSTGRES_USER)=' "$COMPOSE_DIR/.env" || true)
fi
DIR="${BACKUP_DIR:-/var/backups/mice}"
DAILY_DAYS="${BACKUP_DAILY_DAYS:-${BACKUP_RETENTION_DAYS:-35}}"
MONTHLY_MONTHS="${BACKUP_MONTHLY_MONTHS:-12}"
COMPOSE="${COMPOSE:-docker compose}"
DB_SERVICE="${DB_SERVICE:-db}"
PGDB="${POSTGRES_DB:-mice}"
PGUSER_="${POSTGRES_USER:-postgres}"

to_epoch() { date -u -d "$1" +%s; }

# Retention (pure): reads backup base names (mice-YYYYmmddTHHMMSSZ.dump.gz[.gpg]) on stdin, prints the expired ones.
# Keep: younger than DAILY_DAYS, or the first backup of its month while that month is < MONTHLY_MONTHS months back.
expired_backups() {
  local now_epoch="$1" days="$2" months="$3"
  local -a files=()
  local f
  while IFS= read -r f; do
    [[ "$f" =~ ^mice-[0-9]{8}T[0-9]{6}Z\.dump\.gz(\.gpg)?$ ]] && files+=("$f")
  done
  [ "${#files[@]}" -eq 0 ] && return 0
  local now_ym; now_ym=$(date -u -d "@$now_epoch" +%Y%m)
  local now_idx=$(( 10#${now_ym:0:4} * 12 + 10#${now_ym:4:2} - 1 ))
  declare -A first=()
  local s ym
  while IFS= read -r f; do
    s="${f#mice-}"; ym="${s:0:6}"
    [ -z "${first[$ym]:-}" ] && first[$ym]="$f"
  done < <(printf '%s\n' "${files[@]}" | sort)
  local epoch age idx
  for f in $(printf '%s\n' "${files[@]}" | sort); do
    s="${f#mice-}"; ym="${s:0:6}"
    epoch=$(to_epoch "${s:0:4}-${s:4:2}-${s:6:2}T${s:9:2}:${s:11:2}:${s:13:2}Z")
    age=$(( (now_epoch - epoch) / 86400 ))
    [ "$age" -lt "$days" ] && continue
    idx=$(( 10#${ym:0:4} * 12 + 10#${ym:4:2} - 1 ))
    if [ "${first[$ym]}" = "$f" ] && [ $(( now_idx - idx )) -lt "$months" ]; then continue; fi
    echo "$f"
  done
}

now_epoch() { if [ -n "${BACKUP_NOW:-}" ]; then to_epoch "$BACKUP_NOW"; else date -u +%s; fi; }

if [ "$MODE" = "list" ]; then
  LDIR="${1:-$DIR}"
  ls -1 "$LDIR" 2>/dev/null | expired_backups "$(now_epoch)" "$DAILY_DAYS" "$MONTHLY_MONTHS"
  exit 0
fi

STAMP="$(date -u -d "@$(now_epoch)" +%Y%m%dT%H%M%SZ)"
FILE="$DIR/mice-$STAMP.dump.gz"
dc() { (cd "$COMPOSE_DIR" && $COMPOSE "$@"); }

if [ "$MODE" = "dry" ]; then
  echo "cd $COMPOSE_DIR && $COMPOSE exec -T $DB_SERVICE pg_dump -U $PGUSER_ -d $PGDB --format=custom --compress=0 --no-owner | gzip -6 > $FILE"
  echo "gunzip -c $FILE | $COMPOSE exec -T $DB_SERVICE pg_restore --list | grep 'TABLE public projects'"
  [ -n "${BACKUP_GPG_RECIPIENT:-}" ] && echo "gpg --encrypt --recipient $BACKUP_GPG_RECIPIENT $FILE → $FILE.gpg"
  echo "sha256sum → .sha256; retention: daily ${DAILY_DAYS} days + monthly ${MONTHLY_MONTHS} months in $DIR"
  [ -n "${BACKUP_OFFSITE_CMD:-}" ] && echo "off-site: $BACKUP_OFFSITE_CMD"
  exit 0
fi

on_fail() {
  local rc=$?
  rm -f "$FILE.partial" 2>/dev/null || true
  echo "[backup] FAILED (exit $rc) $(date -u +%FT%TZ)" >&2
  if [ -n "${BACKUP_ON_FAILURE_CMD:-}" ]; then bash -c "$BACKUP_ON_FAILURE_CMD" || true; fi
  exit "$rc"
}
trap on_fail ERR

umask 077
mkdir -p "$DIR"
chmod 700 "$DIR"
echo "[backup] $(date -u +%FT%TZ) dumping $PGDB → $FILE"
# custom format uncompressed inside the container, gzip on the host (pg_restore reads it back from stdin)
dc exec -T "$DB_SERVICE" pg_dump -U "$PGUSER_" -d "$PGDB" --format=custom --compress=0 --no-owner | gzip -6 > "$FILE.partial"
gzip -t "$FILE.partial"
# sanity: the archive must list the core tables
# (count, not grep -q: an early-exiting grep would SIGPIPE the producer under pipefail)
tables=$(gunzip -c "$FILE.partial" | dc exec -T "$DB_SERVICE" pg_restore --list | grep -c "TABLE public projects" || true)
[ "${tables:-0}" -ge 1 ] || { echo "[backup] archive check failed (no projects table)" >&2; false; }
mv "$FILE.partial" "$FILE"
if [ -n "${BACKUP_GPG_RECIPIENT:-}" ]; then
  gpg --batch --yes --trust-model always --encrypt --recipient "$BACKUP_GPG_RECIPIENT" --output "$FILE.gpg" "$FILE"
  rm -f "$FILE"
  FILE="$FILE.gpg"
fi
(cd "$DIR" && sha256sum "$(basename "$FILE")" > "$(basename "$FILE").sha256")
echo "[backup] ok $(du -h "$FILE" | cut -f1) $FILE"

# retention (daily + monthly)
for f in $(ls -1 "$DIR" | expired_backups "$(now_epoch)" "$DAILY_DAYS" "$MONTHLY_MONTHS"); do
  rm -f "$DIR/$f" "$DIR/$f.sha256"
  echo "[backup] expired $f"
done

if [ -n "${BACKUP_OFFSITE_CMD:-}" ]; then
  export BACKUP_FILE="$FILE" BACKUP_DIR="$DIR"
  echo "[backup] off-site copy"
  bash -c "$BACKUP_OFFSITE_CMD"
fi
echo "[backup] done"
