#!/usr/bin/env bash
# Закрывает на сервере вход по паролю и вход под root по SSH (остаётся вход по ключу пользователем deploy).
# Запускается ОДИН раз под root, вручную; безопасно повторять. Перед запуском убедитесь, что вход по ключу работает:
#   ssh -i <ключ> deploy@сервер whoami
# Запуск (пароль root спросят в последний раз):
#   cmd /c "type scripts\server\harden-ssh.sh | ssh root@185.191.141.45 ""tr -d '\r' | bash -s"""
# Что делает: кладёт файл /etc/ssh/sshd_config.d/00-storego-hardening.conf (читается раньше 50-cloud-init.conf и основного файла, поэтому
# его значения главные), проверяет настройки (sshd -t) и только потом перечитывает конфигурацию. Текущие соединения не рвутся.
# Откат (через веб-консоль провайдера, она не зависит от SSH):
#   rm /etc/ssh/sshd_config.d/00-storego-hardening.conf && systemctl reload ssh
# После этого root-задачи выполняются через веб-консоль провайдера (под root по паролю) или по ключу, если добавить его root-у.
set -euo pipefail

if [ "$(id -u)" -ne 0 ]; then
  echo "Запустите под root." >&2
  exit 1
fi
if [ ! -s /home/deploy/.ssh/authorized_keys ]; then
  echo "У пользователя deploy нет ключа в authorized_keys: вход по ключу не настроен, пароль не отключаю." >&2
  exit 1
fi

CONF=/etc/ssh/sshd_config.d/00-storego-hardening.conf
cat > "$CONF" <<'EOF'
# StoreGo: только вход по ключу. Создан scripts/server/harden-ssh.sh
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin prohibit-password
PubkeyAuthentication yes
EOF
chmod 644 "$CONF"

if ! sshd -t; then
  rm -f "$CONF"
  echo "Проверка конфигурации не прошла, файл удалён, ничего не изменено." >&2
  exit 1
fi
systemctl reload ssh 2>/dev/null || systemctl reload sshd

echo "== действующие значения:"
sshd -T | grep -E '^(passwordauthentication|kbdinteractiveauthentication|permitrootlogin|pubkeyauthentication) '
echo "Готово. Откройте НОВОЕ окно и проверьте вход по ключу: ssh -i <ключ> deploy@сервер whoami"
