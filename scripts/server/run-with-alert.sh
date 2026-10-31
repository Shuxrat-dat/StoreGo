#!/usr/bin/env bash
# Запускает команду и при ошибке присылает алерт в Telegram с названием, кодом выхода и последними строками вывода.
# Использование (из cron): run-with-alert.sh "Ночная копия базы" ~/storego/backup.sh
# Вывод команды остаётся в stdout/stderr (cron пишет его в журнал). Код выхода команды сохраняется.
set -uo pipefail

NAME="${1:?Использование: run-with-alert.sh \"название\" команда [аргументы]}"
shift
DIR="$HOME/storego"
OUT="$(mktemp)"
trap 'rm -f "$OUT"' EXIT

"$@" >"$OUT" 2>&1
CODE=$?
cat "$OUT"
if [ "$CODE" -ne 0 ]; then
  "$DIR/alert.sh" "СБОЙ: $NAME (код $CODE). Последние строки: $(tail -n 8 "$OUT" | tr '\n' ' ' | cut -c1-900)"
fi
exit "$CODE"
