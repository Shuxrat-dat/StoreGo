#!/usr/bin/env bash
# Отправка сообщения в Telegram владельцу сервера через бота StoreGo (под пользователем deploy).
# Использование: alert.sh "текст сообщения"
# Токен берётся из ~/storego/.env (TELEGRAM_BOT_TOKEN), чат — ALERT_CHAT_ID (записывает alert-setup.sh). Токен передаётся curl через
# stdin-конфиг, поэтому не виден в списке процессов и не печатается. Нет токена или чата, нет связи с Telegram: сообщение пишется в
# ~/storego/backups/alert.log, скрипт НЕ падает (алерт не должен ломать то, о чём он сообщает).
set -uo pipefail

DIR="$HOME/storego"
ENV_FILE="$DIR/.env"
LOG="$DIR/backups/alert.log"
TEXT="${1:?Использование: alert.sh \"текст\"}"
mkdir -p "$DIR/backups"

get() { grep -m1 "^$1=" "$ENV_FILE" 2>/dev/null | cut -d= -f2- || true; }
TOKEN="$(get TELEGRAM_BOT_TOKEN)"
CHAT="$(get ALERT_CHAT_ID)"
HOST="$(hostname -s)"
STAMP="$(date '+%F %T')"
FULL="[$HOST $STAMP] $TEXT"

# Маскируем всё, что похоже на токен бота, на случай если он попал в текст.
FULL="$(printf '%s' "$FULL" | sed -E 's/[0-9]{8,}:[A-Za-z0-9_-]{30,}/<token hidden>/g')"
FULL="${FULL:0:3500}"

printf '%s | %s\n' "$STAMP" "$TEXT" | sed -E 's/[0-9]{8,}:[A-Za-z0-9_-]{30,}/<token hidden>/g' >> "$LOG"

if [ -z "$TOKEN" ] || [ -z "$CHAT" ]; then
  echo "Telegram для алертов не настроен (нужен TELEGRAM_BOT_TOKEN и ALERT_CHAT_ID): сообщение только в $LOG" >&2
  exit 0
fi

printf 'url = "https://api.telegram.org/bot%s/sendMessage"\n' "$TOKEN" \
  | curl -sS -m 20 --retry 3 --retry-delay 3 --retry-all-errors -K - -o /dev/null -w '' --data-urlencode "chat_id=$CHAT" --data-urlencode "text=$FULL" \
  || echo "Не удалось отправить сообщение в Telegram (записано в $LOG)" >&2
exit 0
