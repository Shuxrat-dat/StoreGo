# Установка ярлыков StoreGo на ПК магазина (облачная версия: программа работает на сервере, на ПК ничего не ставится).
# Запуск двойным щелчком по install-kassa.bat или вручную:
#   powershell -ExecutionPolicy Bypass -File install-kassa.ps1                 (спросит про автозапуск)
#   powershell -ExecutionPolicy Bypass -File install-kassa.ps1 -Autostart      (касса открывается при входе в Windows)
#   powershell -ExecutionPolicy Bypass -File install-kassa.ps1 -NoAutostart
#   powershell -ExecutionPolicy Bypass -File install-kassa.ps1 -Check          (только проверить ПК, ничего не менять)
#   powershell -ExecutionPolicy Bypass -File install-kassa.ps1 -Remove         (удалить ярлыки)
# Что делает: находит Chrome (иначе Edge), проверяет доступность сервера, копирует иконку в %LOCALAPPDATA%\StoreGo
# (ярлыки не зависят от флешки) и создаёт ярлыки «Касса StoreGo» и «Кабинет владельца StoreGo» на рабочем столе.
# Права администратора не нужны: ярлыки создаются для текущего пользователя Windows.
# Поиск браузера и флаги окна кассы повторяют scripts/ops/shortcut-lib.ts (browserCandidates, browserArgs):
# меняя одно, поменяйте и другое. Отличие: касса открывается сразу по адресу сервера, без локальной заставки.
# Файл сохранён в UTF-8 с BOM: иначе Windows PowerShell 5.1 искажает русский текст.
param(
  [string]$Server = "app.storego.yurtora.uz",
  [switch]$Autostart,
  [switch]$NoAutostart,
  [switch]$Check,
  [switch]$Remove
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$KassaName = "Касса StoreGo"
$CabinetName = "Кабинет владельца StoreGo"
$KassaUrl = "https://$Server/pos"
$CabinetUrl = "https://$Server/app"
$DataDir = Join-Path $env:LOCALAPPDATA "StoreGo"
$IconFile = Join-Path $DataDir "storego.ico"
# Отдельный профиль браузера для кассы: иначе, если обычный Chrome уже открыт, флаги печати без окна и полного экрана
# игнорируются. Кассир входит в этом окне один раз, браузер запоминает вход.
$KassaProfile = Join-Path $DataDir "kassa-browser"
$Desktop = [Environment]::GetFolderPath("Desktop")
$Startup = [Environment]::GetFolderPath("Startup")

function Ok([string]$text) { Write-Host ("  [OK] " + $text) -ForegroundColor Green }
function Warn([string]$text) { Write-Host ("  [!]  " + $text) -ForegroundColor Yellow }
function Finish([int]$code) {
  if (-not [Console]::IsInputRedirected) { Write-Host ""; Read-Host "Нажмите Enter, чтобы закрыть окно" | Out-Null }
  exit $code
}
function Fail([string]$text) {
  Write-Host ""
  Write-Host ("ОШИБКА: " + $text) -ForegroundColor Red
  Finish 1
}

function Find-Browser {
  $pf = $env:ProgramFiles
  $pf86 = ${env:ProgramFiles(x86)}
  $candidates = @(
    @{ Name = "Google Chrome"; Exe = "$pf\Google\Chrome\Application\chrome.exe" },
    @{ Name = "Google Chrome"; Exe = "$pf86\Google\Chrome\Application\chrome.exe" },
    @{ Name = "Google Chrome"; Exe = "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe" },
    @{ Name = "Microsoft Edge"; Exe = "$pf86\Microsoft\Edge\Application\msedge.exe" },
    @{ Name = "Microsoft Edge"; Exe = "$pf\Microsoft\Edge\Application\msedge.exe" }
  )
  foreach ($c in $candidates) {
    if ($c.Exe -and (Test-Path -LiteralPath $c.Exe)) { return $c }
  }
  return $null
}

# Сервер отвечает {"status":"ok"} на /api/health, если программа и база работают.
function Test-Server {
  try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $r = Invoke-WebRequest -Uri "https://$Server/api/health" -UseBasicParsing -TimeoutSec 15
    return ($r.StatusCode -eq 200 -and $r.Content -match '"ok"')
  } catch {
    return $false
  }
}

function Join-Args([string[]]$list) {
  return ($list | ForEach-Object { if ($_ -match '\s') { '"' + $_ + '"' } else { $_ } }) -join " "
}

function New-Shortcut([string]$dir, [string]$name, [string]$target, [string]$arguments, [string]$description) {
  $shell = New-Object -ComObject WScript.Shell
  $link = $shell.CreateShortcut((Join-Path $dir "$name.lnk"))
  $link.TargetPath = $target
  $link.Arguments = $arguments
  $link.WorkingDirectory = Split-Path $target -Parent
  $link.Description = $description
  $link.IconLocation = "$IconFile,0"
  $link.Save()
  Ok ("создан ярлык: " + $link.FullName)
}

function Remove-Shortcut([string]$dir, [string]$name) {
  $file = Join-Path $dir "$name.lnk"
  if (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file -Force; Ok ("удалён: " + $file) }
}

Write-Host "StoreGo: ярлыки кассы и кабинета ($Server)"
Write-Host ""

if ($Remove) {
  Remove-Shortcut $Desktop $KassaName
  Remove-Shortcut $Desktop $CabinetName
  Remove-Shortcut $Startup $KassaName
  Write-Host "Готово. Профиль браузера кассы оставлен в $KassaProfile (там сохранён вход кассира)."
  Finish 0
}

Write-Host "1/3 Проверка браузера..."
$browser = Find-Browser
if (-not $browser) { Fail "Не найден ни Google Chrome, ни Microsoft Edge. Установите Chrome (google.com/chrome) и запустите установку ещё раз." }
Ok ($browser.Name + ": " + $browser.Exe)

Write-Host "2/3 Проверка связи с сервером https://$Server ..."
if (Test-Server) {
  Ok "сервер отвечает"
} else {
  Warn "сервер не ответил. Проверьте интернет на этом ПК. Ярлыки всё равно можно создать: касса откроется, когда появится связь."
}

if ($Check) {
  Write-Host ""
  Write-Host "Проверка закончена (-Check): ничего не изменено."
  Finish 0
}

$startup = $false
if ($Autostart) { $startup = $true }
elseif (-not $NoAutostart -and -not [Console]::IsInputRedirected) {
  $answer = Read-Host "Открывать кассу автоматически при входе в Windows? (д/н, по умолчанию н)"
  $startup = $answer -match '^\s*(д|да|y|yes)\s*$'
}

Write-Host "3/3 Создание ярлыков..."
New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
$sourceIcon = Join-Path $PSScriptRoot "storego.ico"
if (-not (Test-Path -LiteralPath $sourceIcon)) { Fail "Рядом со скриптом нет файла storego.ico. Скопируйте на флешку всю папку kassa целиком." }
Copy-Item -LiteralPath $sourceIcon -Destination $IconFile -Force

# Окно кассы: режим приложения (без адресной строки), во весь экран, печать чека без окна выбора принтера
# (на принтер Windows «по умолчанию»), без автоперевода страниц (он искажал бы названия и суммы).
$kassaArgs = Join-Args @(
  "--app=$KassaUrl",
  "--start-fullscreen",
  "--kiosk-printing",
  "--user-data-dir=$KassaProfile",
  "--disable-features=Translate,TranslateUI",
  "--no-first-run",
  "--no-default-browser-check"
)
# Кабинет владельца: отдельное окно в обычном профиле браузера (вход общий с обычным браузером).
$cabinetArgs = Join-Args @("--app=$CabinetUrl")

# Старая локальная версия (scripts/ops/shortcut.ts): её ярлыки открывают localhost и запускают программу на этом ПК.
# Убираем их, чтобы не продавать по ошибке в старую базу. Сама папка программы (C:\storego) и её база НЕ удаляются:
# это запасной вариант. Вернуть старые ярлыки: в папке программы npm run ops:shortcut.
foreach ($old in @("StoreGo Касса", "StoreGo Запустить программу", "StoreGo Программа")) {
  Remove-Shortcut $Desktop $old
  Remove-Shortcut $Startup $old
}
# Задание Планировщика «StoreGo POS» (запуск старой программы при входе) создаётся install-autostart.ts только админом.
# schtasks пишет в stderr, если задания нет; в PowerShell 5.1 при Stop это исключение, поэтому через cmd и try/catch.
$taskFound = $false
try { cmd /c 'schtasks /Query /TN "StoreGo POS" >nul 2>&1'; $taskFound = ($LASTEXITCODE -eq 0) } catch { $taskFound = $false }
if ($taskFound) {
  $disabled = $false
  try { cmd /c 'schtasks /Change /TN "StoreGo POS" /DISABLE >nul 2>&1'; $disabled = ($LASTEXITCODE -eq 0) } catch { $disabled = $false }
  if ($disabled) { Ok "автозапуск старой программы (задание «StoreGo POS») отключён" }
  else { Warn "не удалось отключить задание «StoreGo POS»: запустите установку от имени администратора или отключите его в Планировщике заданий." }
}

New-Shortcut $Desktop $KassaName $browser.Exe $kassaArgs "StoreGo: касса"
New-Shortcut $Desktop $CabinetName $browser.Exe $cabinetArgs "StoreGo: кабинет владельца"
if ($startup) {
  New-Shortcut $Startup $KassaName $browser.Exe $kassaArgs "StoreGo: касса (автозапуск)"
} else {
  Remove-Shortcut $Startup $KassaName
  Write-Host "  Автозапуск не включён."
}

Write-Host ""
Write-Host "Готово. ПЕРЕЗАГРУЗИТЕ компьютер (так старая программа точно остановится), затем откройте «$KassaName» и войдите своим логином."
Write-Host "Выход из полноэкранного режима — F11, закрыть окно — Alt+F4."
Write-Host "Чек печатается без окна выбора принтера: сделайте чековый принтер принтером «по умолчанию» (Параметры → Принтеры и сканеры) и проверьте пробной продажей."
Finish 0
