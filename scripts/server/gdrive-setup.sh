#!/usr/bin/env bash
# Подключение Google Drive для копий (под пользователем deploy) со СВОИМ идентификатором приложения Google (OAuth client_id).
# Общий идентификатор rclone закрывается в 2026 году, поэтому используем свой (docs/DEPLOYMENT.md).
# Запуск с компьютера владельца (ключ -t нужен для ввода, -L пробрасывает порт для входа в браузере):
#   ssh -t -L 53682:127.0.0.1:53682 -i <ключ> deploy@сервер "bash ~/storego/gdrive-setup.sh"
# Скрипт спросит Client ID (виден), Client Secret (скрыт), затем покажет ссылку для входа в Google; открыть её нужно в браузере
# на компьютере владельца. Секреты не попадают в командную строку, историю и вывод. Доступ только к файлам, созданным rclone.
set -euo pipefail

export PATH="$HOME/bin:$PATH"
command -v rclone >/dev/null || { echo "Нет rclone в ~/bin." >&2; exit 1; }

read -r -p "Client ID: " CLIENT_ID
read -r -s -p "Client Secret (ввод скрыт): " CLIENT_SECRET
echo
[ -n "$CLIENT_ID" ] && [ -n "$CLIENT_SECRET" ] || { echo "Пустое значение, ничего не изменено." >&2; exit 1; }
case "$CLIENT_ID$CLIENT_SECRET" in *[[:space:]]*) echo "В значениях не должно быть пробелов или переносов (вставили один раз?)." >&2; exit 1;; esac
[[ "$CLIENT_ID" == *.apps.googleusercontent.com ]] || { echo "Client ID должен заканчиваться на .apps.googleusercontent.com" >&2; exit 1; }

umask 077
# Токен в вывод не печатается (stdout скрыт); ссылка для входа выводится rclone в stderr.
rclone config create gdrive drive \
  client_id="$CLIENT_ID" client_secret="$CLIENT_SECRET" scope=drive.file >/dev/null
chmod 600 "$HOME/.config/rclone/rclone.conf"
echo "Проверка доступа:"
rclone mkdir gdrive:storego-backups 2>&1 | grep -v NOTICE || true
echo "Готово: Google Drive подключён с собственным client_id (папка storego-backups)."
