#!/usr/bin/env bash
# Однократная настройка алертов (под пользователем deploy, ПОСЛЕ того как владелец подключил Telegram в кабинете):
# берёт чат первого подключённого получателя из базы (notification_recipients), записывает его номер в ~/storego/.env как ALERT_CHAT_ID
# (чтобы алерты работали и когда база недоступна) и отправляет проверочное сообщение. Номер чата не печатается.
# Использование: bash ~/storego/alert-setup.sh
set -euo pipefail

DIR="$HOME/storego"
cd "$DIR"
set -a
# shellcheck disable=SC1091
. ./.env
set +a

CHAT="$(docker compose -f docker-compose.prod.yml exec -T postgres \
  psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At \
  -c "select chat_id from notification_recipients where chat_id is not null and enabled order by linked_at nulls last limit 1" | tr -d '[:space:]')"
[[ "$CHAT" =~ ^-?[0-9]+$ ]] || { echo "Нет подключённого Telegram-получателя. Подключите Telegram в кабинете (Настройки, Telegram-отчёты)." >&2; exit 1; }

umask 077
TMP="$(mktemp "$DIR/.env.XXXXXX")"
grep -v '^ALERT_CHAT_ID=' "$DIR/.env" > "$TMP" || true
printf 'ALERT_CHAT_ID=%s\n' "$CHAT" >> "$TMP"
chmod 600 "$TMP"
mv "$TMP" "$DIR/.env"
echo "ALERT_CHAT_ID записан в .env (значение не показывается)."

"$DIR/alert.sh" "Алерты StoreGo подключены: сюда будут приходить сообщения о сбоях сайта, копий, диска и сертификатов."
echo "Проверочное сообщение отправлено, проверьте Telegram."
