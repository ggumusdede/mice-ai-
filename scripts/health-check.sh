#!/usr/bin/env bash
# Minimal ops monitoring for the single-server Docker pilot (docs/15 §6.4). Run by cron every 5 minutes:
#   */5 * * * * cd /opt/mice && scripts/health-check.sh >> /var/log/mice-health.log 2>&1
#
# Checks (each → OK / WARN / CRIT / SKIP):
#   api_ready      GET $HEALTH_BASE_URL/api/ready  (200 = DB up + migrations applied)                       CRIT otherwise
#   worker         GET $HEALTH_BASE_URL/api/health/worker (503 = no worker pass within WORKER_STALE_SECONDS) CRIT
#                  (HEALTH_CHECK_WORKER=0 when the worker profile is not used)
#   disk_pgdata    free % of the database volume (df inside the db container)        WARN < HEALTH_DISK_WARN_PCT (20)
#   disk:<path>    free % of each existing host path in HEALTH_DISK_PATHS            CRIT < HEALTH_DISK_CRIT_PCT (10)
#   backup_age     newest logical dump in $BACKUP_DIR older than HEALTH_BACKUP_MAX_AGE_HOURS (26)  CRIT
#   wal_archive    pg_stat_archiver: last failure newer than last success, or a WAL segment waiting (.ready) longer than
#                  HEALTH_WAL_MAX_LAG_MIN (15) → CRIT; archive_mode off while PITR_ENABLED=1 → CRIT
#   pitr_backup    newest pgBackRest backup older than HEALTH_PITR_MAX_AGE_DAYS (8)                CRIT
#   backup_verify  last successful scripts/backup-verify.sh older than HEALTH_VERIFY_MAX_AGE_DAYS (8; 0 = off) WARN
#   tls            certificate of HEALTH_TLS_HOST (default: host of an https PUBLIC_BASE_URL) expires in < HEALTH_TLS_WARN_DAYS
#                  (14) → WARN, < HEALTH_TLS_CRIT_DAYS (7) → CRIT; unreachable → SKIP (api_ready covers the app itself)
#
# Alerts (deduplicated with a state file — no message every 5 minutes):
#   the set of failing checks (name + level) changed → alert (or "resolved" when everything is OK again);
#   unchanged but still failing → a reminder every HEALTH_REMIND_HOURS (24).
#   The alert runs ALERT_CMD (same pattern as BACKUP_ON_FAILURE_CMD) with ALERT_LEVEL (OK|WARN|CRIT), ALERT_KIND
#   (alert|reminder|resolved), ALERT_SUBJECT, ALERT_BODY in the environment and the body on stdin; ready-made senders:
#   scripts/alert-send.sh mail|ntfy|slack|telegram|webhook. If ALERT_CMD fails the state is not advanced (retried next run).
#   OPS ALERT ONLY: goes to the agency's own admin / operator (ALERT_MAIL_TO, own webhook) — never to customers or
#   suppliers (invariant 6: only system notices to the agency's own admin are automatic).
#
# Options: --print (run the checks, print, no alert, no state change)
# Environment (also read from COMPOSE_DIR/.env): HEALTH_* ALERT_* BACKUP_DIR PUBLIC_BASE_URL WEB_PORT PITR_ENABLED
#   PITR_STANZA; HEALTH_BASE_URL (default http://127.0.0.1:$WEB_PORT), HEALTH_STATE_FILE
#   (default ~/.local/state/mice/health.state), HEALTH_SKIP="tls backup_verify" (names to skip)
# Test hooks: HEALTH_RESULTS_FILE (lines "LEVEL<TAB>name<TAB>message" instead of the real checks), HEALTH_NOW (epoch s)
# Exit code: 0 all OK, 1 WARN, 2 CRIT.
set -uo pipefail
# shellcheck source=scripts/lib/ops-common.sh
. "$(dirname "$0")/lib/ops-common.sh"
ops_load_env 'HEALTH_[A-Z_]+|ALERT_[A-Z_]+|BACKUP_DIR|PUBLIC_BASE_URL|WEB_PORT|PITR_ENABLED|PITR_STANZA|WORKER_STALE_SECONDS'

PRINT_ONLY=""
case "${1:-}" in
  --print) PRINT_ONLY=1 ;;
  -h|--help) sed -n '2,36p' "$0"; exit 0 ;;
  "") ;;
  *) echo "unknown argument: $1" >&2; exit 2 ;;
esac

NOW="${HEALTH_NOW:-$(date +%s)}"
BASE_URL="${HEALTH_BASE_URL:-http://127.0.0.1:${WEB_PORT:-8080}}"
STATE_FILE="${HEALTH_STATE_FILE:-${XDG_STATE_HOME:-${HOME:-/tmp}/.local/state}/mice/health.state}"
WARN_PCT="${HEALTH_DISK_WARN_PCT:-20}"
CRIT_PCT="${HEALTH_DISK_CRIT_PCT:-10}"
BACKUP_DIR_="${BACKUP_DIR:-/var/backups/mice}"
HOST_LABEL="${HEALTH_HOST_LABEL:-$(hostname -s 2>/dev/null || echo server)}"
RESULTS=()

add() { RESULTS+=("$1"$'\t'"$2"$'\t'"$3"); }
skipped() { [[ " ${HEALTH_SKIP:-} " == *" $1 "* ]]; }

# ---------------------------------------------------------------- pure helpers (unit-tested)
# disk level from free percentage
disk_level() { local free="$1"; if [ "$free" -lt "$CRIT_PCT" ]; then echo CRIT; elif [ "$free" -lt "$WARN_PCT" ]; then echo WARN; else echo OK; fi; }
# free % from `df -P` output (2nd line, 5th column "NN%")
df_free_pct() { awk 'NR==2 { gsub("%","",$5); print 100-$5 }'; }

# ---------------------------------------------------------------- checks
http_check() {
  local name="$1" path="$2" code
  code=$(curl -s -o /dev/null -m "${HEALTH_HTTP_TIMEOUT:-10}" -w '%{http_code}' "$BASE_URL$path" 2>/dev/null) || true
  if [ "$code" = "200" ]; then add OK "$name" "$path 200"; else add CRIT "$name" "$path → HTTP ${code:-none}"; fi
}

check_disk() {
  local free lvl p
  if ! skipped disk_pgdata; then
    free=$(dc exec -T "$DB_SERVICE" df -P /var/lib/postgresql/data 2>/dev/null | df_free_pct)
    if [[ "$free" =~ ^[0-9]+$ ]]; then lvl=$(disk_level "$free"); add "$lvl" disk_pgdata "${free}% free on the database volume"
    else add CRIT disk_pgdata "cannot read the database volume (db container down?)"; fi
  fi
  for p in ${HEALTH_DISK_PATHS:-/ /var/lib/docker $BACKUP_DIR_}; do
    [ -e "$p" ] || continue
    skipped "disk:$p" && continue
    free=$(df -P "$p" 2>/dev/null | df_free_pct)
    [[ "$free" =~ ^[0-9]+$ ]] || continue
    lvl=$(disk_level "$free"); add "$lvl" "disk:$p" "${free}% free"
  done
}

check_backup_age() {
  local newest age max_h="${HEALTH_BACKUP_MAX_AGE_HOURS:-26}"
  newest=$(ops_newest_dump "$BACKUP_DIR_")
  if [ -z "$newest" ]; then add CRIT backup_age "no logical backup in $BACKUP_DIR_"; return; fi
  age=$(( (NOW - $(stat -c %Y "$BACKUP_DIR_/$newest")) / 3600 ))
  if [ "$age" -ge "$max_h" ]; then add CRIT backup_age "newest $newest is ${age}h old (max ${max_h}h)"
  else add OK backup_age "newest $newest ${age}h old"; fi
}

check_wal() {
  local out mode failed failing last_ok ready oldest lag_s=$(( ${HEALTH_WAL_MAX_LAG_MIN:-15} * 60 ))
  # failing: the newest attempt failed (compared at full timestamp precision, not truncated seconds)
  out=$(dc exec -T --user postgres "$DB_SERVICE" psql -X -At -F ' ' -d postgres -c \
    "SELECT current_setting('archive_mode'), a.failed_count,
            coalesce(a.last_failed_time > a.last_archived_time, a.last_failed_time IS NOT NULL),
            coalesce(extract(epoch FROM a.last_archived_time)::bigint, 0),
            r.n, coalesce(extract(epoch FROM now() - r.oldest)::bigint, 0)
       FROM pg_stat_archiver a,
            (SELECT count(*) AS n, min(modification) AS oldest FROM pg_ls_archive_statusdir() WHERE name LIKE '%.ready') r" 2>/dev/null)
  read -r mode failed failing last_ok ready oldest <<<"$out"
  if ! [[ "${oldest:-}" =~ ^[0-9]+$ ]]; then add CRIT wal_archive "cannot query pg_stat_archiver (db container down?)"; return; fi
  if [ "$mode" != "on" ] && [ "$mode" != "always" ]; then add CRIT wal_archive "archive_mode=$mode while PITR_ENABLED=1 (restart db after the image update)"; return; fi
  if [ "$failing" = "t" ]; then add CRIT wal_archive "archiving is failing (failed_count=$failed, last failure after last success) — docker compose logs db"; return; fi
  if [ "$ready" -gt 0 ] && [ "$oldest" -gt "$lag_s" ]; then add CRIT wal_archive "$ready WAL segment(s) waiting, oldest $(( oldest / 60 )) min (max ${HEALTH_WAL_MAX_LAG_MIN:-15})"; return; fi
  local since="never"; [ "$last_ok" -gt 0 ] && since="$(( (NOW - last_ok) / 60 )) min ago"
  add OK wal_archive "last archived $since, waiting $ready, failed_count $failed"
}

check_pitr_backup() {
  local json stop max_d="${HEALTH_PITR_MAX_AGE_DAYS:-8}" age
  json=$(dc exec -T --user postgres "$DB_SERVICE" pgbackrest --stanza="${PITR_STANZA:-mice}" --output=json info 2>/dev/null)
  # every backup has "timestamp":{"start":N,"stop":M}; take the newest stop
  stop=$(printf '%s' "$json" | grep -oE '"stop":[0-9]+' | cut -d: -f2 | sort -n | tail -1)
  if ! [[ "${stop:-}" =~ ^[0-9]+$ ]]; then add CRIT pitr_backup "no pgBackRest backup yet — run scripts/pitr-backup.sh full"; return; fi
  age=$(( (NOW - stop) / 86400 ))
  if [ "$age" -ge "$max_d" ]; then add CRIT pitr_backup "newest base backup is ${age} days old (max ${max_d})"
  else add OK pitr_backup "newest base backup ${age} day(s) old"; fi
}

check_verify() {
  local max_d="${HEALTH_VERIFY_MAX_AGE_DAYS:-8}" f="$BACKUP_DIR_/.verify-last-ok" age
  [ "$max_d" = "0" ] && return
  if [ ! -f "$f" ]; then add WARN backup_verify "scripts/backup-verify.sh never succeeded"; return; fi
  age=$(( (NOW - $(stat -c %Y "$f")) / 86400 ))
  if [ "$age" -ge "$max_d" ]; then add WARN backup_verify "last successful verification ${age} days ago"
  else add OK backup_verify "verified ${age} day(s) ago: $(cut -d' ' -f2- "$f")"; fi
}

check_tls() {
  local host="${HEALTH_TLS_HOST:-}" end end_s days
  if [ -z "$host" ]; then
    case "${PUBLIC_BASE_URL:-}" in https://*) host="${PUBLIC_BASE_URL#https://}"; host="${host%%/*}" ;; *) return ;; esac
  fi
  end=$(echo | timeout 15 openssl s_client -connect "${host%%:*}:${HEALTH_TLS_PORT:-443}" -servername "${host%%:*}" 2>/dev/null \
        | openssl x509 -noout -enddate 2>/dev/null | cut -d= -f2)
  if [ -z "$end" ] || ! end_s=$(date -d "$end" +%s 2>/dev/null); then add SKIP tls "$host not reachable — expiry not checked"; return; fi
  days=$(( (end_s - NOW) / 86400 ))
  if [ "$days" -lt "${HEALTH_TLS_CRIT_DAYS:-7}" ]; then add CRIT tls "$host certificate expires in ${days} days"
  elif [ "$days" -lt "${HEALTH_TLS_WARN_DAYS:-14}" ]; then add WARN tls "$host certificate expires in ${days} days"
  else add OK tls "$host certificate valid ${days} more days"; fi
}

run_checks() {
  skipped api_ready || http_check api_ready /api/ready
  if ops_true "${HEALTH_CHECK_WORKER:-1}" && ! skipped worker; then http_check worker /api/health/worker; fi
  check_disk
  skipped backup_age || check_backup_age
  if ops_true "${PITR_ENABLED:-1}"; then
    skipped wal_archive || check_wal
    skipped pitr_backup || check_pitr_backup
  fi
  skipped backup_verify || check_verify
  skipped tls || check_tls
}

if [ -n "${HEALTH_RESULTS_FILE:-}" ]; then
  while IFS= read -r l; do [ -n "$l" ] && RESULTS+=("$l"); done < "$HEALTH_RESULTS_FILE"
else
  run_checks
fi

# ---------------------------------------------------------------- evaluate
LEVEL=OK
SIG=""
for r in "${RESULTS[@]}"; do
  IFS=$'\t' read -r lvl name _msg <<<"$r"
  case "$lvl" in
    CRIT) LEVEL=CRIT ;;
    WARN) [ "$LEVEL" = OK ] && LEVEL=WARN ;;
  esac
  case "$lvl" in CRIT|WARN) SIG+="$name=$lvl " ;; esac
done
SIG=$(printf '%s' "$SIG" | tr ' ' '\n' | sed '/^$/d' | sort | tr '\n' ' ' | sed 's/ $//')
STAMP=$(date -u -d "@$NOW" +%FT%TZ)
echo "[health] $STAMP $LEVEL${SIG:+ ($SIG)}"
for r in "${RESULTS[@]}"; do IFS=$'\t' read -r lvl name msg <<<"$r"; printf '[health]   %-4s %-16s %s\n' "$lvl" "$name" "$msg"; done
case "$LEVEL" in OK) rc=0 ;; WARN) rc=1 ;; *) rc=2 ;; esac
[ -n "$PRINT_ONLY" ] && exit "$rc"

# ---------------------------------------------------------------- dedup + alert
mkdir -p "$(dirname "$STATE_FILE")"
exec 9>>"$STATE_FILE.lock"
if command -v flock >/dev/null 2>&1; then flock -n 9 || { echo "[health] another run holds the lock"; exit "$rc"; }; fi
PREV_SIG="" LAST_ALERT=0
if [ -f "$STATE_FILE" ]; then
  PREV_SIG=$(sed -n 's/^sig=//p' "$STATE_FILE")
  LAST_ALERT=$(sed -n 's/^last_alert=//p' "$STATE_FILE"); [[ "$LAST_ALERT" =~ ^[0-9]+$ ]] || LAST_ALERT=0
fi
KIND=""
if [ "$SIG" != "$PREV_SIG" ]; then
  if [ -z "$SIG" ]; then KIND=resolved; else KIND=alert; fi
elif [ -n "$SIG" ] && [ $(( NOW - LAST_ALERT )) -ge $(( ${HEALTH_REMIND_HOURS:-24} * 3600 )) ]; then
  KIND=reminder
fi

if [ -n "$KIND" ]; then
  case "$KIND" in
    resolved) SUBJECT="[MICE $HOST_LABEL] OK — resolved: ${PREV_SIG}" ;;
    reminder) SUBJECT="[MICE $HOST_LABEL] $LEVEL (still failing): $SIG" ;;
    *)        SUBJECT="[MICE $HOST_LABEL] $LEVEL: $SIG" ;;
  esac
  BODY="$SUBJECT"$'\n'"$STAMP"$'\n'
  for r in "${RESULTS[@]}"; do IFS=$'\t' read -r lvl name msg <<<"$r"; [ "$lvl" = OK ] && [ "$KIND" != resolved ] && continue; BODY+="$lvl $name: $msg"$'\n'; done
  BODY+=$'\n'"Ops alert from scripts/health-check.sh (docs/15 §6.4). Not sent to customers or suppliers."
  sent=1
  if [ -n "${ALERT_CMD:-}" ]; then
    if ! (cd "$COMPOSE_DIR" && ALERT_LEVEL="$LEVEL" ALERT_KIND="$KIND" ALERT_SUBJECT="$SUBJECT" ALERT_BODY="$BODY" \
          bash -c "$ALERT_CMD" <<<"$BODY"); then
      sent=0; echo "[health] ALERT_CMD failed — will retry on the next run" >&2
    fi
  else
    echo "[health] ALERT ($KIND, no ALERT_CMD set): $SUBJECT"
  fi
  if [ "$sent" = 1 ]; then
    printf 'sig=%s\nlast_alert=%s\nlevel=%s\n' "$SIG" "$NOW" "$LEVEL" > "$STATE_FILE.tmp" && mv "$STATE_FILE.tmp" "$STATE_FILE"
    echo "[health] $KIND sent: $SUBJECT"
  fi
elif [ ! -f "$STATE_FILE" ]; then
  printf 'sig=%s\nlast_alert=%s\nlevel=%s\n' "$SIG" 0 "$LEVEL" > "$STATE_FILE"
fi
exit "$rc"
