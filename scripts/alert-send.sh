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
#   ALERT_CMD=scripts/alert-send.sh whatsapp    WhatsApp Cloud API template WHATSAPP_TEMPLATE_CRITICAL_ALERT (the same Meta-approved
#                                               template as the critical-notice fallback, owner decision 05.12.2026) from
#                                               WHATSAPP_PHONE_NUMBER_ID / WHATSAPP_TOKEN to ALERT_WHATSAPP_TO (the admin's own
#                                               number(s), E.164, comma-separated)
#   ALERT_CMD="scripts/alert-send.sh mail,whatsapp"   several channels; every one is tried, exit 0 if at least one succeeded
#                                               (owner decision 11.12.2026: ops alerts by e-mail + WhatsApp)
#
# Reads ALERT_SUBJECT / ALERT_BODY / ALERT_LEVEL / ALERT_KIND (set by health-check.sh; defaults for a manual test:
#   scripts/alert-send.sh mail   → "[MICE] test alert"). Secrets (SMTP password, bot token, webhook URL) are handed to curl
# on stdin (-K -), not on the command line. Values come from the environment or COMPOSE_DIR/.env.
# ALERT_DRY_RUN=1 prints the curl config instead of sending (tests).
set -euo pipefail
# shellcheck source=scripts/lib/ops-common.sh
. "$(dirname "$0")/lib/ops-common.sh"
ops_load_env 'ALERT_[A-Z_]+|WHATSAPP_PHONE_NUMBER_ID|WHATSAPP_TOKEN|WHATSAPP_API_VERSION|WHATSAPP_TEMPLATE_CRITICAL_ALERT|WHATSAPP_TEMPLATE_CRITICAL_ALERT_LANGUAGE|WHATSAPP_TEMPLATE_LANGUAGE|PUBLIC_BASE_URL|SMTP_HOST|SMTP_PORT|SMTP_SECURE|SMTP_USER|SMTP_PASS|SMTP_ENVELOPE_FROM'

CHANNEL="${1:-}"
# several channels: run each, succeed if any succeeded (a dead SMTP must not swallow the WhatsApp alert and vice versa)
if [[ "$CHANNEL" == *,* ]]; then
  ok=0; IFS=',' read -r -a chans <<<"$CHANNEL"
  for c in "${chans[@]}"; do c="${c// /}"; [ -n "$c" ] || continue
    if "$0" "$c"; then ok=1; else echo "alert-send: channel $c failed" >&2; fi
  done
  [ "$ok" = 1 ] || exit 2
  exit 0
fi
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
  whatsapp)
    [ -n "${ALERT_WHATSAPP_TO:-}" ] || die "ALERT_WHATSAPP_TO is required (the agency admin's own number, E.164)"
    if [ -z "${WHATSAPP_PHONE_NUMBER_ID:-}" ] || [ -z "${WHATSAPP_TOKEN:-}" ]; then die "WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_TOKEN are required"; fi
    tpl="${WHATSAPP_TEMPLATE_CRITICAL_ALERT:-critical_alert}"
    lang="${WHATSAPP_TEMPLATE_CRITICAL_ALERT_LANGUAGE:-${WHATSAPP_TEMPLATE_LANGUAGE:-tr}}"
    # template critical_alert: {{1}} count, {{2}} title, {{3}} link — no personal data, only the server status line
    title="${SUBJECT:0:60}"
    link="${PUBLIC_BASE_URL:-https://app.worldmiceclub.com}/"
    rc=0; IFS=',' read -r -a nums <<<"$ALERT_WHATSAPP_TO"
    for n in "${nums[@]}"; do n="${n// /}"; n="${n#+}"; [ -n "$n" ] || continue
      payload="{\"messaging_product\":\"whatsapp\",\"to\":$(json_str "$n"),\"type\":\"template\",\"template\":{\"name\":$(json_str "$tpl"),\"language\":{\"code\":$(json_str "$lang")},\"components\":[{\"type\":\"body\",\"parameters\":[{\"type\":\"text\",\"text\":\"1\"},{\"type\":\"text\",\"text\":$(json_str "$title")},{\"type\":\"text\",\"text\":$(json_str "$link")}]}]}}"
      send "url = $(kq "https://graph.facebook.com/${WHATSAPP_API_VERSION:-v21.0}/${WHATSAPP_PHONE_NUMBER_ID}/messages")"$'\n'"header = $(kq "Authorization: Bearer ${WHATSAPP_TOKEN}")" \
        -H 'Content-Type: application/json' --data-binary "$payload" || rc=$?
    done
    [ "$rc" = 0 ] || exit "$rc" ;;
  *) die "usage: alert-send.sh mail|whatsapp|ntfy|slack|telegram|webhook (or a comma list, e.g. mail,whatsapp)" ;;
esac
