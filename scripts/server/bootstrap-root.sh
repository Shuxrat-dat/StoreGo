#!/usr/bin/env bash
# Подготовка пустого сервера Ubuntu 24.04 под StoreGo (DEPLOYMENT.md). Запускается ОДИН раз под root, вручную; безопасно повторять.
# Делает: swap 2 ГБ (на сервере 1 ГБ памяти), Docker из официального репозитория Docker, файервол (открыты только 22, 80, 443),
# добавляет пользователя deploy в группу docker. Парольный вход по SSH НЕ отключает: сначала проверьте вход по ключу.
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive

if [ "$(id -u)" -ne 0 ]; then
  echo "Запустите под root." >&2
  exit 1
fi
if ! id deploy >/dev/null 2>&1; then
  echo "Нет пользователя deploy. Сначала создайте его и добавьте ключ." >&2
  exit 1
fi

echo "== swap 2 ГБ"
if ! swapon --show | grep -q '/swapfile'; then
  fallocate -l 2G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
fi
grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
echo 'vm.swappiness=10' > /etc/sysctl.d/99-storego-swap.conf
sysctl -p /etc/sysctl.d/99-storego-swap.conf >/dev/null

echo "== Docker (официальный репозиторий)"
apt-get update -y
apt-get install -y ca-certificates curl ufw
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" > /etc/apt/sources.list.d/docker.list
apt-get update -y
apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
usermod -aG docker deploy
systemctl enable --now docker

echo "== файервол: только 22, 80, 443"
ufw default deny incoming
ufw default allow outgoing
ufw allow 22/tcp
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable

echo "== готово"
docker --version
docker compose version
ufw status
swapon --show
