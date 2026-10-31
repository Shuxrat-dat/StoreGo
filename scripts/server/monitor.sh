#!/usr/bin/env bash
# Проверка состояния сервера (под пользователем deploy, по cron каждые 5 минут) с алертами в Telegram через alert.sh.
# Проверяет: программа и лендинг отвечают по HTTPS, все контейнеры работают и здоровы, место на диске, память, свежесть ночной копии и копии
# в облаке (не старше 26 часов), срок сертификатов (не меньше 14 дней). Не спамит: о проблеме сообщает один раз, напоминает раз в 3 часа
# и пишет «восстановлено», когда проблема ушла. Состояние хранится в ~/storego/.alert-state. При OK ничего не печатает.
set -uo pipefail

DIR="$HOME/storego"
STATE="$DIR/.alert-state"
COMPOSE="docker compose -f $DIR/docker-compose.prod.yml"
REMIND_SECONDS=$((3 * 3600))
mkdir -p "$STATE"
cd "$DIR"

get() { grep -m1 "^$1=" "$DIR/.env" 2>/dev/null | cut -d= -f2- || true; }
APP_SITE="$(get SITE_ADDRESS)"
LANDING_SITE="$(get LANDING_ADDRESS)"
NOW="$(date +%s)"

# report <ключ> <ok|fail> <текст>
report() {
  local key="$1" status="$2" text="$3" file="$STATE/$1" last
  if [ "$status" = "fail" ]; then
    if [ ! -f "$file" ]; then
      echo "$NOW" > "$file"
      "$DIR/alert.sh" "ПРОБЛЕМА: $text"
    else
      last="$(cat "$file")"
      if [ $((NOW - last)) -ge "$REMIND_SECONDS" ]; then
        echo "$NOW" > "$file"
        "$DIR/alert.sh" "ВСЁ ЕЩЁ: $text"
      fi
    fi
  elif [ -f "$file" ]; then
    rm -f "$file"
    "$DIR/alert.sh" "ВОССТАНОВЛЕНО: $text"
  fi
}

# 1) Программа и лендинг
if [ -n "$APP_SITE" ]; then
  if curl -fsS -m 20 "https://$APP_SITE/api/health" 2>/dev/null | grep -q '"ok"'; then
    report app_health ok "программа $APP_SITE отвечает"
  else
    report app_health fail "программа https://$APP_SITE/api/health не отвечает ok"
  fi
fi
if [ -n "$LANDING_SITE" ]; then
  if curl -fsS -m 20 -o /dev/null "https://$LANDING_SITE/" 2>/dev/null; then
    report landing ok "лендинг $LANDING_SITE открывается"
  else
    report landing fail "лендинг https://$LANDING_SITE не открывается"
  fi
fi

# 2) Контейнеры
BAD="$($COMPOSE ps -a --format '{{.Name}}|{{.State}}|{{.Health}}' 2>/dev/null | awk -F'|' '$2!="running" || $3=="unhealthy" {print $1" ("$2" "$3")"}' | tr '\n' ' ')"
if [ -n "$BAD" ]; then report containers fail "контейнеры не в порядке: $BAD"; else report containers ok "все контейнеры работают"; fi

# 3) Диск
DISK="$(df --output=pcent / | tail -n1 | tr -dc '0-9')"
if [ "${DISK:-0}" -ge 85 ]; then report disk fail "диск заполнен на ${DISK}%"; else report disk ok "диск ${DISK}%"; fi

# 4) Память: мало доступной и сильно занят swap
AVAIL="$(free -m | awk '/^Mem:/ {print $7}')"
SWAPUSED="$(free -m | awk '/^Swap:/ {print $3}')"
if [ "${AVAIL:-999}" -lt 80 ] && [ "${SWAPUSED:-0}" -gt 1200 ]; then
  report memory fail "мало памяти: доступно ${AVAIL} МБ, swap занят ${SWAPUSED} МБ"
else
  report memory ok "памяти достаточно"
fi

# 5) Свежесть копий (не старше 26 часов)
if [ -n "$(find "$DIR/backups" -maxdepth 1 -name 'storego-*.sql.gz' -mmin -1560 2>/dev/null | head -n1)" ]; then
  report backup_local ok "ночная копия свежая"
else
  report backup_local fail "нет свежей ночной копии базы (старше 26 часов)"
fi
if [ -f "$DIR/backups/.offsite-ok" ] && [ -n "$(find "$DIR/backups/.offsite-ok" -mmin -1560 2>/dev/null)" ]; then
  report backup_offsite ok "копия в облаке свежая"
else
  report backup_offsite fail "нет свежей копии в облаке (отправка старше 26 часов)"
fi

# 6) Сертификаты (не меньше 14 дней)
for host in "$APP_SITE" "$LANDING_SITE"; do
  [ -n "$host" ] || continue
  END="$(echo | openssl s_client -servername "$host" -connect "$host:443" 2>/dev/null | openssl x509 -noout -enddate 2>/dev/null | cut -d= -f2)"
  key="cert_${host//[^a-zA-Z0-9]/_}"
  if [ -z "$END" ]; then
    report "$key" fail "не удалось прочитать сертификат $host"
    continue
  fi
  DAYS=$(( ($(date -d "$END" +%s) - NOW) / 86400 ))
  if [ "$DAYS" -lt 14 ]; then report "$key" fail "сертификат $host истекает через $DAYS дн."; else report "$key" ok "сертификат $host в порядке ($DAYS дн.)"; fi
done
exit 0
