# Мастер установки StoreGo на моноблок (Windows). Запускается из StoreGo-Setup-*.exe (через install.cmd) или вручную:
#   powershell -ExecutionPolicy Bypass -File install.ps1 [-Dir C:\storego] [-BackupDir D:\storego-backups]
# Что делает: проверяет Node.js и Docker, распаковывает релиз, ставит зависимости, создаёт .env, запускает программу,
# создаёт владельца, включает автозапуск и ярлыки. Повторный запуск на той же папке = обновление (.env и данные не трогаются).
# Параметры для проверки и нестандартных случаев: -Check (только проверить компьютер, ничего не менять),
# -DbPort / -AppPort (если 5432 или 3000 заняты), -NoOwner, -NoStart, -NoAutostart (не создавать задания Планировщика и ярлыки).
param(
  [string]$Dir = "C:\storego",
  [string]$Archive = "",
  [string]$BackupDir = "",
  [int]$DbPort = 5432,
  [int]$AppPort = 3000,
  [switch]$Check,
  [switch]$NoOwner,
  [switch]$NoStart,
  [switch]$NoAutostart
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
if ($Archive -eq "") { $Archive = Join-Path $PSScriptRoot "storego.tar.gz" }

function Say([string]$text) { Write-Host $text }
function Ok([string]$text) { Write-Host ("  [OK] " + $text) -ForegroundColor Green }
function Warn([string]$text) { Write-Host ("  [!]  " + $text) -ForegroundColor Yellow }
function Finish([int]$code) {
  if (-not $Check -and -not [Console]::IsInputRedirected) { Write-Host ""; Read-Host "Нажмите Enter, чтобы закрыть окно" | Out-Null }
  exit $code
}
function Fail([string]$text) {
  Write-Host ""
  Write-Host ("ОШИБКА: " + $text) -ForegroundColor Red
  Finish 1
}
function Ask([string]$question, [string]$default = "") {
  if ($Check -or [Console]::IsInputRedirected) { return $default }
  $answer = Read-Host $question
  if ($answer -eq "") { return $default }
  return $answer
}

# Шаг с проверкой кода выхода внешней команды.
function Step([string]$title, [scriptblock]$action) {
  Say ""
  Say ("== " + $title)
  & $action
  if ($LASTEXITCODE -ne 0) { Fail ($title + ": команда завершилась с ошибкой (код " + $LASTEXITCODE + "). Подробности выше.") }
}

function Test-Command([string]$name) { return [bool](Get-Command $name -ErrorAction SilentlyContinue) }

function Test-Health([int]$port) {
  try {
    $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 3 -Uri ("http://localhost:" + $port + "/api/health")
    return ($r.StatusCode -eq 200)
  } catch { return $false }
}

# Предлагает поставить недостающую программу через winget. После установки нужен новый запуск мастера (обновится PATH).
function Offer-Winget([string]$title, [string]$id) {
  if (-not (Test-Command "winget")) {
    Warn ($title + " не найден. Установите его вручную и запустите мастер снова.")
    return
  }
  $answer = Ask ("Установить " + $title + " через winget сейчас? (д/Н)") "н"
  if ($answer -match "^(д|y)") {
    winget install --id $id -e --accept-package-agreements --accept-source-agreements
    Warn ($title + ": после установки закройте это окно и запустите мастер ещё раз.")
  }
}

Say "StoreGo: установка на моноблок"
Say ("Папка программы: " + $Dir)

if ($Check) { Say "(режим проверки: ничего не меняется)" } else { Start-Transcript -Path (Join-Path $env:TEMP "storego-install.log") -Append | Out-Null }

# --- 1. Проверка компьютера ---
Say ""
Say "== Проверка компьютера"
$problems = 0

if ($Dir -match "\s") { Warn "В пути к папке есть пробелы. Выберите папку без пробелов, например C:\storego."; $problems++ }
elseif ($Dir -match "^[A-Za-z]:\\Program Files") { Warn "Не ставьте программу в Program Files."; $problems++ }
else { Ok "Папка подходит" }

$nodeOk = $false
if (Test-Command "node") {
  $v = (node -v).Trim().TrimStart("v")
  $major = [int]($v.Split(".")[0])
  if ($major -ge 20) { Ok ("Node.js " + $v); $nodeOk = $true } else { Warn ("Node.js " + $v + " слишком старый, нужен 20 и новее (лучше LTS 24)."); $problems++ }
} else { Warn "Node.js не найден."; $problems++ }
if ((Test-Command "npm") -or (Test-Command "npm.cmd")) { Ok "npm" } else { Warn "npm не найден."; $problems++ }

$tarExe = Join-Path $env:SystemRoot "System32\tar.exe"
if (Test-Path $tarExe) { Ok "tar" } else { Warn "tar.exe не найден (нужна Windows 10 1803 и новее)."; $problems++ }

if (Test-Command "docker") {
  & docker info *> $null
  if ($LASTEXITCODE -eq 0) { Ok "Docker запущен" } else { Warn "Docker установлен, но не запущен. Откройте Docker Desktop, дождитесь зелёного значка и запустите мастер снова."; $problems++ }
} else { Warn "Docker не найден."; $problems++ }

if (Test-Path $Archive) { Ok "Архив программы найден" } else { Warn ("Нет архива программы: " + $Archive); $problems++ }

if ($Check) {
  Say ""
  if ($problems -eq 0) { Say "Компьютер готов к установке."; exit 0 }
  Say ("Найдено проблем: " + $problems); exit 1
}

if (-not (Test-Command "node")) { Offer-Winget "Node.js LTS" "OpenJS.NodeJS.LTS" }
if (-not (Test-Command "docker")) { Offer-Winget "Docker Desktop" "Docker.DockerDesktop" }
if ($problems -gt 0) { Fail "Сначала устраните проблемы выше, затем запустите мастер снова. Ничего не установлено." }

# --- 2. Новая установка или обновление ---
$envFile = Join-Path $Dir ".env"
$update = Test-Path $envFile
if ($update) {
  Say ""
  Say "Найдена существующая установка: будет обновление. Файл .env, база и копии не меняются."
  $port = $AppPort
  $line = Get-Content $envFile | Where-Object { $_ -match "^PORT=\d+" } | Select-Object -First 1
  if ($line) { $port = [int]($line -replace "^PORT=", ""); $AppPort = $port }
  if (Test-Health $port) { Fail "Программа сейчас работает. Закройте окно кассы, остановите задание «StoreGo POS» (Планировщик заданий) или перезагрузите моноблок и запустите мастер снова." }
}

# --- 3. Распаковка и зависимости ---
Step "Распаковка программы" {
  New-Item -ItemType Directory -Force -Path $Dir | Out-Null
  & $tarExe -xzf $Archive -C $Dir
}
Set-Location $Dir
Step "Установка зависимостей (нужен интернет, 1–3 минуты)" { & npm.cmd ci }

# --- 4. Настройки ---
if (-not $update) {
  Step "Создание .env (пароли генерируются, на экран не выводятся)" { & npm.cmd run ops:make-env -- --port $DbPort }

  $text = [System.IO.File]::ReadAllText($envFile)
  $text = $text -replace "(?m)^PORT=\d+", ("PORT=" + $AppPort)
  if ($BackupDir -eq "") { $BackupDir = Ask "Папка для резервных копий (лучше на другом диске или флешке, например D:\storego-backups; Enter — пропустить)" "" }
  if ($BackupDir -ne "") {
    try { New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null; $text = $text -replace "(?m)^BACKUP_DIR=.*", ("BACKUP_DIR=" + $BackupDir) }
    catch { Warn ("Папка копий не создана: " + $_.Exception.Message + ". Впишите BACKUP_DIR в .env позже.") }
  } else { Warn "BACKUP_DIR не задан: копии пойдут в папку backups на этом же диске. Это ненадёжно." }
  [System.IO.File]::WriteAllText($envFile, $text, (New-Object System.Text.UTF8Encoding($false)))
  Ok ".env готов. СОХРАНИТЕ копию файла .env в надёжном месте (флешка, менеджер паролей): без него базу не восстановить."
}

# --- 5. Запуск ---
if (-not $NoStart) {
  Say ""
  Say "== Запуск программы (первый раз скачивается образ базы, подождите)"
  $runner = Join-Path $Dir "scripts\ops\run-pos.cmd"
  Start-Process -FilePath "cmd.exe" -ArgumentList "/c", ('"' + $runner + '"') -WorkingDirectory $Dir -WindowStyle Minimized
  $up = $false
  for ($i = 0; $i -lt 90; $i++) {
    if (Test-Health $AppPort) { $up = $true; break }
    Start-Sleep -Seconds 4
  }
  if (-not $up) { Fail ("Программа не ответила за 6 минут. Смотрите журнал: " + (Join-Path $Dir "logs\supervisor.log")) }
  Ok ("Программа работает: http://localhost:" + $AppPort)

  if (-not $update -and -not $NoOwner) {
    Say ""
    Say "== Владелец магазина"
    & npm.cmd run owner:create
    if ($LASTEXITCODE -ne 0) { Warn "Владелец не создан. Позже: npm run owner:create (в папке программы)." }
  }
}

# --- 6. Автозапуск и ярлыки (необязательные шаги: сбой не отменяет установку) ---
Say ""
Say "== Автозапуск и ярлыки"
if ($NoAutostart) {
  Warn "Пропущено по параметру -NoAutostart. Позже: npm run ops:autostart и npm run ops:shortcut."
} else {
  & npm.cmd run ops:autostart
  if ($LASTEXITCODE -ne 0) { Warn "Автозапуск не создан. Позже: npm run ops:autostart." }
  & npm.cmd run ops:shortcut
  if ($LASTEXITCODE -ne 0) { Warn "Ярлыки не созданы. Позже: npm run ops:shortcut." }
}

Say ""
Say "Готово."
Say ("Касса: http://localhost:" + $AppPort + "  (ярлык «StoreGo Касса» на рабочем столе)")
Say "Дальше: Docker Desktop -> Settings -> General -> «Start Docker Desktop when you sign in»;"
Say "в Windows включите автоматический вход и отключите сон. Подробно: docs\RUNBOOK.md, чек-лист в разделе 10."
Say ("Журнал установки: " + (Join-Path $env:TEMP "storego-install.log"))
Stop-Transcript | Out-Null
Finish 0
