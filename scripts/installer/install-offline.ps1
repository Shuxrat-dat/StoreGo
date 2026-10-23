# Мастер автономной установки StoreGo (Windows 64 бит): Node.js и PostgreSQL уже внутри, Docker и интернет не нужны.
# Запускается из StoreGo-Setup-Full-*.exe (через install.cmd) или вручную:
#   powershell -ExecutionPolicy Bypass -File install-offline.ps1 [-Dir C:\storego] [-BackupDir D:\storego-backups]
# Что делает: проверяет компьютер, распаковывает всё в папку программы, создаёт .env, запускает программу и встроенную базу,
# создаёт владельца, включает автозапуск и ярлыки. Повторный запуск на той же папке = обновление (.env, данные и копии не трогаются).
# Параметры: -Check (только проверить компьютер), -DbPort / -AppPort (если порты заняты), -NoOwner, -NoStart, -NoAutostart.
param(
  [string]$Dir = "C:\storego",
  [string]$Archive = "",
  [string]$BackupDir = "",
  [int]$DbPort = 54330,
  [int]$AppPort = 3000,
  [switch]$Check,
  [switch]$NoOwner,
  [switch]$NoStart,
  [switch]$NoAutostart
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
if ($Archive -eq "") { $Archive = Join-Path $PSScriptRoot "storego-full.tar.gz" }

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
function Step([string]$title, [scriptblock]$action) {
  Say ""
  Say ("== " + $title)
  & $action
  if ($LASTEXITCODE -ne 0) { Fail ($title + ": команда завершилась с ошибкой (код " + $LASTEXITCODE + "). Подробности выше.") }
}
function Test-Health([int]$port) {
  try {
    $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 3 -Uri ("http://localhost:" + $port + "/api/health")
    return ($r.StatusCode -eq 200)
  } catch { return $false }
}
function Test-PortFree([int]$port) {
  return -not (Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue)
}

Say "StoreGo: автономная установка на моноблок"
Say ("Папка программы: " + $Dir)
if ($Check) { Say "(режим проверки: ничего не меняется)" } else { Start-Transcript -Path (Join-Path $env:TEMP "storego-install.log") -Append | Out-Null }

$envFile = Join-Path $Dir ".env"
$update = Test-Path $envFile

# --- 1. Проверка компьютера ---
Say ""
Say "== Проверка компьютера"
$problems = 0
if ($Dir -match "\s") { Warn "В пути к папке есть пробелы. Выберите папку без пробелов, например C:\storego."; $problems++ }
elseif ($Dir -match "^[A-Za-z]:\\Program Files") { Warn "Не ставьте программу в Program Files."; $problems++ }
else { Ok "Папка подходит" }

if ([Environment]::Is64BitOperatingSystem) { Ok "Windows 64 бит" } else { Warn "Нужна 64-разрядная Windows."; $problems++ }

$tarExe = Join-Path $env:SystemRoot "System32\tar.exe"
if (Test-Path $tarExe) { Ok "tar" } else { Warn "tar.exe не найден (нужна Windows 10 1803 и новее)."; $problems++ }

if (Test-Path $Archive) { Ok "Архив программы найден" } else { Warn ("Нет архива программы: " + $Archive); $problems++ }

try {
  $root = [System.IO.Path]::GetPathRoot($Dir)
  if ($root -and (Test-Path $root)) {
    $free = (Get-PSDrive -Name $root.Substring(0, 1)).Free
    if ($free -ge 3GB) { Ok ("Свободно " + [math]::Round($free / 1GB, 1) + " ГБ") } else { Warn "Мало места на диске (нужно не меньше 3 ГБ)."; $problems++ }
  }
} catch { Warn "Не удалось проверить свободное место." }

if (-not $update) {
  if (Test-PortFree $AppPort) { Ok ("Порт " + $AppPort + " свободен") } else { Warn ("Порт " + $AppPort + " занят другой программой. Укажите другой: -AppPort 3001."); $problems++ }
  if (Test-PortFree $DbPort) { Ok ("Порт базы " + $DbPort + " свободен") } else { Warn ("Порт базы " + $DbPort + " занят. Укажите другой: -DbPort 54331."); $problems++ }
}

if ($Check) {
  Say ""
  if ($problems -eq 0) { Say "Компьютер готов к установке."; exit 0 }
  Say ("Найдено проблем: " + $problems); exit 1
}
if ($problems -gt 0) { Fail "Сначала устраните проблемы выше, затем запустите мастер снова. Ничего не установлено." }

# --- 2. Новая установка или обновление ---
$pgCtl = Join-Path $Dir "runtime\pgsql\bin\pg_ctl.exe"
$pgData = Join-Path $Dir "data\pg"
if ($update) {
  Say ""
  Say "Найдена существующая установка: будет обновление. Файл .env, база данных и копии не меняются."
  $port = $AppPort
  $line = Get-Content $envFile | Where-Object { $_ -match "^PORT=\d+" } | Select-Object -First 1
  if ($line) { $port = [int]($line -replace "^PORT=", ""); $AppPort = $port }
  if (Test-Health $port) { Fail "Программа сейчас работает. Закройте окно кассы, остановите задание «StoreGo POS» (Планировщик заданий) или перезагрузите моноблок и запустите мастер снова." }
  if ((Test-Path $pgCtl) -and (Test-Path $pgData)) {
    & $pgCtl status -D $pgData *> $null
    if ($LASTEXITCODE -eq 0) {
      Say "Останавливаю встроенную базу данных перед обновлением (данные сохраняются)…"
      & $pgCtl stop -D $pgData -m fast -w *> $null
      if ($LASTEXITCODE -ne 0) { Fail "Не удалось остановить базу данных. Перезагрузите моноблок и запустите мастер снова." }
    }
  }
  $oldBuild = Join-Path $Dir ".next"
  if (Test-Path $oldBuild) { Remove-Item -Recurse -Force $oldBuild }
}

# --- 3. Распаковка ---
Step "Распаковка программы (1–3 минуты)" {
  New-Item -ItemType Directory -Force -Path $Dir | Out-Null
  & $tarExe -xzf $Archive -C $Dir
}
Set-Location $Dir
$node = Join-Path $Dir "runtime\node\node.exe"
$tsx = Join-Path $Dir "node_modules\tsx\dist\cli.mjs"
if (-not (Test-Path $node)) { Fail "В архиве нет runtime\node\node.exe: установщик собран неверно." }
function Run-Ops([string]$script, [string[]]$scriptArgs = @()) { & $node $tsx $script @scriptArgs }

# --- 4. Настройки ---
if (-not $update) {
  Step "Создание .env (пароли генерируются, на экран не выводятся)" { Run-Ops "scripts\ops\make-env.ts" @("--embedded", "--port", "$DbPort") }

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
  Say "== Запуск программы и встроенной базы данных (первый запуск 1–2 минуты)"
  $runner = Join-Path $Dir "scripts\ops\run-pos.cmd"
  Start-Process -FilePath "cmd.exe" -ArgumentList "/c", ('"' + $runner + '"') -WorkingDirectory $Dir -WindowStyle Minimized
  $up = $false
  for ($i = 0; $i -lt 90; $i++) {
    if (Test-Health $AppPort) { $up = $true; break }
    Start-Sleep -Seconds 4
  }
  if (-not $up) { Fail ("Программа не ответила за 6 минут. Смотрите журналы: " + (Join-Path $Dir "logs\supervisor.log") + " и " + (Join-Path $Dir "logs\postgres.log")) }
  Ok ("Программа работает: http://localhost:" + $AppPort)

  if (-not $update -and -not $NoOwner) {
    Say ""
    Say "== Владелец магазина"
    & $node $tsx "scripts\create-owner.ts"
    if ($LASTEXITCODE -ne 0) { Warn "Владелец не создан. Позже: runtime\node\node.exe node_modules\tsx\dist\cli.mjs scripts\create-owner.ts (в папке программы)." }
  }
}

# --- 6. Автозапуск и ярлыки (необязательные шаги: сбой не отменяет установку) ---
Say ""
Say "== Автозапуск и ярлыки"
if ($NoAutostart) {
  Warn "Пропущено по параметру -NoAutostart."
} else {
  Run-Ops "scripts\ops\install-autostart.ts"
  if ($LASTEXITCODE -ne 0) { Warn "Автозапуск не создан." }
  Run-Ops "scripts\ops\shortcut.ts"
  if ($LASTEXITCODE -ne 0) { Warn "Ярлыки не созданы." }
}

Say ""
Say "Готово."
Say ("Касса: http://localhost:" + $AppPort + "  (ярлык «StoreGo Касса» на рабочем столе)")
Say "Дальше: в Windows включите автоматический вход и отключите сон. Подробно: docs\RUNBOOK.md, чек-лист в разделе 10."
Say ("Журнал установки: " + (Join-Path $env:TEMP "storego-install.log"))
Stop-Transcript | Out-Null
Finish 0
