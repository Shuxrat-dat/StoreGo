#!/usr/bin/env bash
# Ежедневная копия базы на сервере (под пользователем deploy, по cron): pg_dump -> gzip в ~/storego/backups, хранятся 14 последних.
# ВАЖНО: эта копия лежит на ТОМ ЖЕ сервере. Она защищает от ошибки в данных, но не от потери сервера. Копию вне сервера и проверку
# восстановления на чистой базе нужно настроить до первого настоящего клиента (docs/DEPLOYMENT.md).
set -euo pipefail

DIR="$HOME/storego"
KEEP="${BACKUP_KEEP:-14}"
cd "$DIR"
set -a
# shellcheck disable=SC1091
. ./.env
set +a

umask 077
mkdir -p backups
FILE="backups/storego-$(date +%Y%m%d-%H%M%S).sql.gz"
docker compose -f docker-compose.prod.yml exec -T postgres \
  pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner | gzip > "$FILE"

# Пустая или обрезанная копия — это не копия: удаляем и сообщаем об ошибке.
if [ "$(stat -c %s "$FILE")" -lt 2000 ]; then
  rm -f "$FILE"
  echo "Копия слишком мала, удалена: ошибка pg_dump." >&2
  exit 1
fi

ls -1t backups/storego-*.sql.gz | tail -n +"$((KEEP + 1))" | xargs -r rm --
echo "Копия: $FILE ($(du -h "$FILE" | cut -f1))"
