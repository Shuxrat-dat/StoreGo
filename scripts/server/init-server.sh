#!/usr/bin/env bash
# Настройка папки приложения на сервере (под пользователем deploy, без root): ~/storego и файл .env. Запускается при каждом деплое,
# безопасно повторять: существующие пароли и ключи НЕ перезаписываются, недостающие создаются СЛУЧАЙНЫМИ здесь же, на сервере,
# и нигде не печатаются. Адреса сайтов выставляются из аргументов.
# Использование: bash init-server.sh app.storego.yurtora.uz storego.yurtora.uz
#   $1 — адрес программы (кабинет и касса), $2 — адрес лендинга.
set -euo pipefail

APP_SITE="${1:?Использование: init-server.sh <адрес программы> <адрес лендинга>}"
LANDING_SITE="${2:?Использование: init-server.sh <адрес программы> <адрес лендинга>}"
DIR="$HOME/storego"
ENV="$DIR/.env"
mkdir -p "$DIR/backups" "$DIR/deploy" "$DIR/docker/initdb"
chmod 700 "$DIR" "$DIR/backups"

umask 077
[ -f "$ENV" ] || printf '# Секреты StoreGo на сервере. Файл создан init-server.sh, права 600, в Git не попадает.\n' > "$ENV"

has_key() { grep -q "^$1=" "$ENV"; }
value_of() { grep "^$1=" "$ENV" | head -n1 | cut -d= -f2-; }
# Задать значение: заменить строку или добавить новую (безопасно для значений без символов / & \).
set_key() {
  if has_key "$1"; then sed -i "s|^$1=.*|$1=$2|" "$ENV"; else printf '%s=%s\n' "$1" "$2" >> "$ENV"; fi
}
# Только если ключа нет или он пустой.
default_key() {
  if ! has_key "$1" || [ -z "$(value_of "$1")" ]; then set_key "$1" "$2"; fi
}

set_key SITE_ADDRESS "$APP_SITE"
set_key LANDING_ADDRESS "$LANDING_SITE"
default_key POSTGRES_USER pos
default_key POSTGRES_DB pos
default_key POSTGRES_PASSWORD "$(openssl rand -hex 24)"
default_key APP_DB_PASSWORD "$(openssl rand -hex 24)"
default_key APP_TAG latest
default_key LANDING_TAG latest
# Общий ключ приёма заявок: тот же значение получают программа (проверка) и лендинг (отправка). Не короче 16 символов.
default_key LEADS_API_KEY "$(openssl rand -hex 32)"
# Необязательное (пусто = выключено): Telegram-бот отчётов.
default_key TELEGRAM_BOT_TOKEN ""
default_key TELEGRAM_BOT_USERNAME ""
default_key NOTIFY_CRON_KEY ""

chmod 600 "$ENV"
echo "Настроен $ENV (адреса: программа $APP_SITE, лендинг $LANDING_SITE; пароли и ключи не показываются)."
