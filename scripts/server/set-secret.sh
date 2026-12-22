#!/usr/bin/env bash
# Безопасно задать значение в ~/storego/.env на сервере: значение вводится в терминале (по умолчанию СКРЫТО), не попадает в историю
# команд, в чат или в журналы, и не печатается. Старое значение ключа заменяется. Права файла остаются 600.
# Использование (с ключом -t, чтобы был интерактивный терминал):
#   bash set-secret.sh TELEGRAM_BOT_TOKEN            (ввод скрыт)
#   bash set-secret.sh TELEGRAM_BOT_USERNAME visible (ввод виден: не секрет)
set -euo pipefail

KEY="${1:?Использование: set-secret.sh <ИМЯ_КЛЮЧА> [visible]}"
MODE="${2:-hidden}"
ENV="$HOME/storego/.env"
[[ "$KEY" =~ ^[A-Z][A-Z0-9_]*$ ]] || {
  echo "Недопустимое имя ключа. В команде пишется ИМЯ ключа (например TELEGRAM_BOT_TOKEN), а само значение вводится позже, в скрытом запросе." >&2
  echo "Если вы вставили токен или пароль прямо в команду, считайте его раскрытым: отзовите (у бота: @BotFather, /revoke) и создайте новый." >&2
  exit 1
}
[ -f "$ENV" ] || { echo "Нет $ENV: сначала выполните деплой." >&2; exit 1; }

if [ "$MODE" = "visible" ]; then
  read -r -p "$KEY: " VALUE
else
  read -r -s -p "$KEY (ввод скрыт): " VALUE
  echo
fi
[ -n "$VALUE" ] || { echo "Пустое значение, ничего не изменено." >&2; exit 1; }
case "$VALUE" in *$'\n'*|*$'\r'*) echo "Недопустимые символы." >&2; exit 1;; esac

umask 077
TMP="$(mktemp "$ENV.XXXXXX")"
grep -v "^$KEY=" "$ENV" > "$TMP" || true
printf '%s=%s\n' "$KEY" "$VALUE" >> "$TMP"
chmod 600 "$TMP"
mv "$TMP" "$ENV"
echo "Готово: $KEY записан в $ENV (значение не показывается)."
