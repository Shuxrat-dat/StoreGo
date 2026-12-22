#!/usr/bin/env bash
# Копия базы ВНЕ сервера (под пользователем deploy, по cron после ночной копии backup.sh):
#   1) берёт свежую копию ~/storego/backups/storego-*.sql.gz (не старше 26 часов, иначе ошибка),
#   2) шифрует её публичным ключом age из ~/storego/backup-age-recipient.txt (расшифровать можно только приватным ключом владельца,
#      на сервере его НЕТ),
#   3) отправляет в облако через rclone (по умолчанию Google Drive, remote «gdrive», папка storego-backups, доступ только к файлам rclone),
#   4) сверяет размер и контрольную сумму MD5 загруженного файла с локальным,
#   5) удаляет из облака файлы старше OFFSITE_KEEP_DAYS (по умолчанию 30) насовсем, без корзины.
# Все данные уходят зашифрованными. Проверка расшифровки: age -d -i <приватный ключ> файл.sql.gz.age | gunzip | head
# Предупреждение о праве: хранение данных за рубежом нужно проверить по официальным источникам (docs/DEPLOYMENT.md).
set -euo pipefail

export PATH="$HOME/bin:$PATH"
DIR="$HOME/storego"
RECIPIENT_FILE="$DIR/backup-age-recipient.txt"
REMOTE="${OFFSITE_REMOTE:-gdrive:storego-backups}"
KEEP_DAYS="${OFFSITE_KEEP_DAYS:-30}"
MAX_AGE_MIN=$((26 * 60))
cd "$DIR"

[ -s "$RECIPIENT_FILE" ] || { echo "Нет публичного ключа $RECIPIENT_FILE" >&2; exit 1; }
LATEST="$(ls -1t backups/storego-*.sql.gz 2>/dev/null | head -n1 || true)"
[ -n "$LATEST" ] || { echo "Нет копий в $DIR/backups" >&2; exit 1; }
if [ -z "$(find "$LATEST" -mmin "-$MAX_AGE_MIN")" ]; then
  echo "Свежая копия старше 26 часов: $LATEST. Ночная копия не сделана?" >&2
  exit 1
fi

umask 077
TMP="$(mktemp "$DIR/backups/.offsite-XXXXXX")"
trap 'rm -f "$TMP"' EXIT
NAME="$(basename "$LATEST").age"
age -R "$RECIPIENT_FILE" -o "$TMP" "$LATEST"

rclone copyto "$TMP" "$REMOTE/$NAME" --drive-use-trash=false --quiet
LOCAL_SIZE="$(stat -c %s "$TMP")"
LOCAL_MD5="$(md5sum "$TMP" | cut -d' ' -f1)"
REMOTE_SIZE="$(rclone size --json "$REMOTE/$NAME" 2>/dev/null | python3 -c 'import json,sys; print(json.load(sys.stdin)["bytes"])' || echo 0)"
REMOTE_MD5="$(rclone md5sum "$REMOTE/$NAME" 2>/dev/null | cut -d' ' -f1 || true)"
if [ "$REMOTE_SIZE" != "$LOCAL_SIZE" ] || [ "$REMOTE_MD5" != "$LOCAL_MD5" ]; then
  echo "Загруженный файл не совпал с локальным (размер $REMOTE_SIZE/$LOCAL_SIZE, md5 $REMOTE_MD5/$LOCAL_MD5)." >&2
  exit 1
fi

rclone delete "$REMOTE" --min-age "${KEEP_DAYS}d" --drive-use-trash=false --quiet
# Отметка успешной отправки: по её возрасту monitor.sh проверяет свежесть облачной копии.
touch "$DIR/backups/.offsite-ok"
echo "Облачная копия: $REMOTE/$NAME ($LOCAL_SIZE байт, md5 совпал); в облаке: $(rclone lsf "$REMOTE" | wc -l) файл(ов)"
