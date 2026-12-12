# Развёртывание StoreGo на сервер с этого компьютера (docs/DEPLOYMENT.md). Запуск из любой папки в PowerShell:
#   powershell -ExecutionPolicy Bypass -File scripts\server\deploy.ps1                (программа + лендинг)
#   powershell -ExecutionPolicy Bypass -File scripts\server\deploy.ps1 -LandingOnly   (только лендинг: образ программы не пересылается)
# Что делает: собирает образы здесь (на сервере с 1 ГБ памяти собирать нельзя), отправляет их по SSH, копирует файлы compose и Caddy,
# настраивает ~/storego/.env (пароли и ключ заявок создаются на сервере и не показываются), применяет миграции базы,
# перезапускает сервисы и проверяет оба адреса по HTTPS. Пароли в скрипте не используются: вход по ключу.
# Сервер с общим прокси (189.74.100.159: порты 80/443 держит Caddy другого проекта, docs/DEPLOYMENT.md «Общий прокси»):
#   powershell -ExecutionPolicy Bypass -File scripts\server\deploy.ps1 -SharedProxy [-AppOnly]
#   Свой Caddy не запускается; программа и лендинг слушают только 172.18.0.1:8051/8052 (docker-compose.shared-proxy.yml),
#   проверка идёт по внутреннему адресу на сервере, HTTPS — только предупреждение (пока не переключён DNS).
# Сообщения только на английском: Windows PowerShell 5.1 читает файл без BOM как ANSI.
param(
  [string]$Server = "deploy@189.74.100.159",
  [string]$Key = "$env:USERPROFILE\.ssh\storego_deploy2",
  [string]$AppSite = "app.storego.yurtora.uz",
  [string]$LandingSite = "storego.yurtora.uz",
  [string]$YurtoraUrl = "https://yurtora.uz",
  [string]$LandingPath = "A:\AAAA EasyGo\storego-pos-landing",
  [switch]$LandingOnly,
  [switch]$AppOnly,
  [switch]$SharedProxy
)
$ErrorActionPreference = "Stop"
Set-Location (Split-Path (Split-Path $PSScriptRoot -Parent) -Parent)

$sshArgs = @("-i", $Key, "-o", "IdentitiesOnly=yes")
function Remote([string]$cmd) {
  & ssh @sshArgs $Server $cmd
  if ($LASTEXITCODE -ne 0) { throw "Remote command failed: $cmd" }
}
function Send([string]$local, [string]$remote) {
  & scp @sshArgs $local "${Server}:$remote"
  if ($LASTEXITCODE -ne 0) { throw "Copy failed: $local" }
}

$tag = Get-Date -Format "yyyyMMdd-HHmmss"
$compose = "docker compose -f docker-compose.prod.yml"
# Сервисы без своего Caddy: при общем прокси caddy не запускается (порты 80/443 заняты другим проектом).
$upServices = ""
if ($SharedProxy) {
  $compose += " -f docker-compose.shared-proxy.yml"
  $upServices = " postgres app notify-worker landing"
}
if (-not (Test-Path (Join-Path $LandingPath "Dockerfile"))) { throw "Landing project not found at $LandingPath" }

if (-not $LandingOnly) {
  Write-Host "1/7 Building app image storego-app:$tag (several minutes)..."
  docker build -t "storego-app:$tag" .
  if ($LASTEXITCODE -ne 0) { throw "App image build failed" }
}
if (-not $AppOnly) {
  Write-Host "2/7 Building landing image storego-landing:$tag..."
  docker build -t "storego-landing:$tag" --build-arg "NEXT_PUBLIC_YURTORA_URL=$YurtoraUrl" --build-arg "NEXT_PUBLIC_APP_URL=https://$AppSite" $LandingPath
  if ($LASTEXITCODE -ne 0) { throw "Landing image build failed" }
}

Write-Host "3/7 Copying files and configuring .env on the server..."
Send "scripts/server/init-server.sh" "init-server.sh"
Remote "bash ~/init-server.sh $AppSite $LandingSite"
Send "docker-compose.prod.yml" "storego/docker-compose.prod.yml"
if ($SharedProxy) { Send "docker-compose.shared-proxy.yml" "storego/docker-compose.shared-proxy.yml" }
Send "deploy/Caddyfile" "storego/deploy/Caddyfile"
Send "docker/initdb/01-roles.sh" "storego/docker/initdb/01-roles.sh"
# scp с Windows теряет право на исполнение; без него Postgres не запускает скрипт, а подключает его как часть своего (и роль не создаётся).
Remote "chmod 755 ~/storego/docker/initdb/01-roles.sh"
Send "scripts/server/backup.sh" "storego/backup.sh"
Remote "chmod 755 ~/storego/backup.sh"
Send "scripts/server/set-secret.sh" "storego/set-secret.sh"
Remote "chmod 755 ~/storego/set-secret.sh"
Send "scripts/server/backup-offsite.sh" "storego/backup-offsite.sh"
Remote "chmod 755 ~/storego/backup-offsite.sh"
Send "scripts/server/gdrive-setup.sh" "storego/gdrive-setup.sh"
Remote "chmod 755 ~/storego/gdrive-setup.sh"
foreach ($name in @("alert.sh", "alert-setup.sh", "run-with-alert.sh", "monitor.sh")) {
  Send "scripts/server/$name" "storego/$name"
  Remote "chmod 755 ~/storego/$name"
}

Write-Host "4/7 Sending images (compressed by ssh -C; cmd keeps the binary pipe intact)..."
$images = @()
if (-not $AppOnly) { $images += "storego-landing:$tag" }
if (-not $LandingOnly) { $images += "storego-app:$tag" }
cmd /c "docker save $($images -join ' ') | ssh -C -i `"$Key`" -o IdentitiesOnly=yes $Server docker load"
if ($LASTEXITCODE -ne 0) { throw "Image transfer failed" }
if (-not $AppOnly) { Remote "sed -i 's/^LANDING_TAG=.*/LANDING_TAG=$tag/' ~/storego/.env" }
if (-not $LandingOnly) { Remote "sed -i 's/^APP_TAG=.*/APP_TAG=$tag/' ~/storego/.env" }

if (-not $LandingOnly) {
  Write-Host "5/7 Starting the database and applying migrations..."
  Remote "cd ~/storego && $compose up -d --wait postgres"
  Remote "cd ~/storego && $compose run --rm --no-deps app npx prisma migrate deploy"
}

Write-Host "6/7 Starting services..."
Remote "cd ~/storego && $compose up -d --wait$upServices"

if ($SharedProxy) {
  # Проверка по внутреннему адресу (её видит общий Caddy). HTTPS заработает после блоков в Caddyfile прокси и переключения DNS.
  Write-Host "7/7 Checking http://172.18.0.1:8051/api/health and :8052 on the server..."
  Remote "curl -fsS --max-time 15 http://172.18.0.1:8051/api/health | grep -q ok && curl -fsS --max-time 15 -o /dev/null http://172.18.0.1:8052/"
  # До переключения DNS curl падает на сертификате; в PowerShell 5.1 при Stop это исключение, поэтому try/catch.
  $httpsOk = $false
  try {
    $out = & curl.exe -fsS --max-time 15 "https://$AppSite/api/health" 2>$null
    $httpsOk = ($LASTEXITCODE -eq 0 -and $out -match '"ok"')
  } catch { $httpsOk = $false }
  if ($httpsOk) { Write-Host "OK: https://$AppSite is up (image $tag)." }
  else { Write-Host "WARNING: app is up on the server (image $tag), but https://$AppSite does not answer yet: add the site blocks to the shared Caddyfile and point DNS to the server." }
  return
}

Write-Host "7/7 Checking https://$AppSite/api/health and https://$LandingSite/ (certificates may take up to a minute)..."
$appOk = $false
$landingOk = $false
for ($i = 0; $i -lt 12 -and -not ($appOk -and $landingOk); $i++) {
  Start-Sleep -Seconds 10
  if (-not $appOk) {
    $out = & curl.exe -fsS --max-time 15 "https://$AppSite/api/health" 2>$null
    if ($LASTEXITCODE -eq 0 -and $out -match '"ok"') { $appOk = $true }
  }
  if (-not $landingOk) {
    & curl.exe -fsS --max-time 15 -o NUL "https://$LandingSite/" 2>$null
    if ($LASTEXITCODE -eq 0) { $landingOk = $true }
  }
}
Remote "docker image prune -f > /dev/null"
if ($appOk -and $landingOk) { Write-Host "OK: https://$AppSite and https://$LandingSite are up (image $tag)." }
else { throw "Health check failed (app=$appOk, landing=$landingOk): see 'docker compose logs' on the server." }
