#!/usr/bin/env bash
# Ready-made ALERT_CMD senders for scripts/health-check.sh (and usable as BACKUP_ON_FAILURE_CMD). OPS ALERTS ONLY:
# the recipient is the agency's OWN admin / operator — never a customer or supplier (invariant 6, docs/15 §6.4).
#
#   ALERT_CMD=scripts/alert-send.sh mail        e-mail through the API's SMTP settings (SMTP_HOST / SMTP_PORT / SMTP_SECURE /
#                                               SMTP_USER / SMTP_PASS; From: ALERT_MAIL_FROM or SMTP_ENVELOPE_FROM or SMTP_USER)
#                                               to ALERT_MAIL_TO (comma-separated admin addresses), with curl's SMTP client
#   ALERT_CMD=scripts/alert-send.sh ntfy        POST to ALERT_NTFY_URL (e.g. https://ntfy.sh/<secret-topic> or own ntfy server)
#   ALERT_CMD=scripts/alert-send.sh slack       Slack incoming webhook ALERT_SLACK_WEBHOOK_URL
#   ALERT_CMD=scripts/alert-send.sh telegram    bot ALERT_TELEGRAM_BOT_TOKEN → chat ALERT_TELEGRAM_CHAT_ID (the admin's chat)
#   ALERT_CMD=scripts/alert-send.sh webhook     JSON {level,kind,subject,body,host} to ALERT_WEBHOOK_URL (any monitor)
#
# Reads ALERT_SUBJECT / ALERT_BODY / ALERT_LEVEL / ALERT_KIND (set by health-check.sh; defaults for a manual test:
#   scripts/alert-send.sh mail   → "[MICE] test alert"). Secrets (SMTP password, bot token, webhook URL) are handed to curl
# on stdin (-K -), not on the command line. Values come from the environment or COMPOSE_DIR/.env.
# ALERT_DRY_RUN=1 prints the curl config instead of sending (tests).
set -euo pipefail
# shellcheck source=scripts/lib/ops-common.sh
. "$(dirname "$0")/lib/ops-common.sh"
ops_load_env 'ALERT_[A-Z_]+|SMTP_HOST|SMTP_PORT|SMTP_SECURE|SMTP_USER|SMTP_PASS|SMTP_ENVELOPE_FROM'

CHANNEL="${1:-}"
SUBJECT="${ALERT_SUBJECT:-[MICE] test alert}"
BODY="${ALERT_BODY:-Test message from scripts/alert-send.sh ($(hostname 2>/dev/null || echo server)).}"
LEVEL="${ALERT_LEVEL:-WARN}"
KIND="${ALERT_KIND:-alert}"
SUBJECT="${SUBJECT//$'\n'/ }"; SUBJECT="${SUBJECT//$'\r'/ }"

die() { echo "alert-send: $*" >&2; exit 2; }
# JSON string escaping (backslash, quote, control characters)
json_str() {
  local s="$1" out="" c i
  for (( i = 0; i < ${#s}; i++ )); do
    c="${s:i:1}"
    case "$c" in
      '"') out+='\"' ;;
      \\) out+="\\\\" ;;
      $'\n') out+='\n' ;; $'\r') out+='\r' ;; $'\t') out+='\t' ;;
      *) if [[ "$c" < ' ' ]]; then out+=$(printf '\\u%04x' "'$c"); else out+="$c"; fi ;;
    esac
  done
  printf '"%s"' "$out"
}
# curl config file quoting: "…" with \\ and \" escaped
kq() { local s="${1//\\/\\\\}"; s="${s//\"/\\\"}"; printf '"%s"' "$s"; }
send() { # $1 = curl config on stdin-able text; extra args after
  local cfg="$1"; shift
  if ops_true "${ALERT_DRY_RUN:-}"; then printf '%s\n' "$cfg"; printf 'ARG %s\n' "$@"; return 0; fi
  printf '%s\n' "$cfg" | curl -fsS -m "${ALERT_TIMEOUT:-20}" -K - "$@" >/dev/null
}

case "$CHANNEL" in
  mail)
    [ -n "${ALERT_MAIL_TO:-}" ] || die "ALERT_MAIL_TO is required (the agency's own admin address)"
    [ -n "${SMTP_HOST:-}" ] || die "SMTP_HOST is required"
    from="${ALERT_MAIL_FROM:-${SMTP_ENVELOPE_FROM:-${SMTP_USER:-}}}"
    [ -n "$from" ] || die "set ALERT_MAIL_FROM (or SMTP_ENVELOPE_FROM / SMTP_USER)"
    port="${SMTP_PORT:-587}"
    secure="${SMTP_SECURE:-}"; [ -z "$secure" ] && { [ "$port" = 465 ] && secure=true || secure=false; }
    if ops_true "$secure"; then url="smtps://$SMTP_HOST:$port"; else url="smtp://$SMTP_HOST:$port"; fi
    cfg="url = $(kq "$url")"$'\n'"mail-from = $(kq "$from")"
    IFS=',' read -r -a rcpts <<<"$ALERT_MAIL_TO"
    to_hdr=""
    for r in "${rcpts[@]}"; do r="${r// /}"; [ -n "$r" ] || continue; cfg+=$'\n'"mail-rcpt = $(kq "$r")"; to_hdr+="${to_hdr:+, }$r"; done
    ops_true "$secure" || cfg+=$'\n'"ssl-reqd"
    [ -n "${SMTP_USER:-}" ] && cfg+=$'\n'"user = $(kq "${SMTP_USER}:${SMTP_PASS:-}")"
    msg=$(printf 'From: %s\r\nTo: %s\r\nSubject: %s\r\nDate: %s\r\nContent-Type: text/plain; charset=utf-8\r\nX-Mice-Ops-Alert: %s\r\n\r\n%s\r\n' \
      "$from" "$to_hdr" "$SUBJECT" "$(LC_ALL=C date -R)" "$LEVEL" "${BODY//$'\n'/$'\r\n'}")
    if ops_true "${ALERT_DRY_RUN:-}"; then printf '%s\n---\n%s\n' "$cfg" "$msg"; exit 0; fi
    tmp=$(mktemp); trap 'rm -f "$tmp"' EXIT; printf '%s' "$msg" > "$tmp"
    send "$cfg" -T "$tmp" ;;
  ntfy)
    [ -n "${ALERT_NTFY_URL:-}" ] || die "ALERT_NTFY_URL is required"
    prio=default; [ "$LEVEL" = CRIT ] && prio=high; [ "$KIND" = resolved ] && prio=low
    send "url = $(kq "$ALERT_NTFY_URL")"$'\n'"header = $(kq "Title: $SUBJECT")"$'\n'"header = $(kq "Priority: $prio")"$'\n'"header = $(kq "Tags: mice,$LEVEL")" \
      --data-binary "$BODY" ;;
  slack)
    [ -n "${ALERT_SLACK_WEBHOOK_URL:-}" ] || die "ALERT_SLACK_WEBHOOK_URL is required"
    send "url = $(kq "$ALERT_SLACK_WEBHOOK_URL")" -H 'Content-Type: application/json' --data-binary "{\"text\":$(json_str "$BODY")}" ;;
  telegram)
    if [ -z "${ALERT_TELEGRAM_BOT_TOKEN:-}" ] || [ -z "${ALERT_TELEGRAM_CHAT_ID:-}" ]; then die "ALERT_TELEGRAM_BOT_TOKEN and ALERT_TELEGRAM_CHAT_ID are required"; fi
    send "url = $(kq "https://api.telegram.org/bot${ALERT_TELEGRAM_BOT_TOKEN}/sendMessage")" \
      --data-urlencode "chat_id=$ALERT_TELEGRAM_CHAT_ID" --data-urlencode "text=$BODY" ;;
  webhook)
    [ -n "${ALERT_WEBHOOK_URL:-}" ] || die "ALERT_WEBHOOK_URL is required"
    send "url = $(kq "$ALERT_WEBHOOK_URL")" -H 'Content-Type: application/json' --data-binary \
      "{\"level\":$(json_str "$LEVEL"),\"kind\":$(json_str "$KIND"),\"subject\":$(json_str "$SUBJECT"),\"body\":$(json_str "$BODY"),\"host\":$(json_str "$(hostname 2>/dev/null || echo server)")}" ;;
  *) die "usage: alert-send.sh mail|ntfy|slack|telegram|webhook" ;;
esac
