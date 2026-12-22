# Часть установки с правами администратора: драйверы принтеров, брандмауэр, питание. Запускает setup.ps1 (одно окно Windows
# «Разрешить изменения»). Можно запускать повторно: например, если принтер подключили позже (ПРИНТЕРЫ.cmd).
# Ошибка одного шага не мешает остальным: программа работает и без них.
param(
  [string]$Dir = "C:\storego",
  [int]$AppPort = 3000,
  [switch]$PrintersOnly
)
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$drivers = Join-Path $PSScriptRoot "drivers"
Start-Transcript -Path (Join-Path $env:ProgramData "storego-system.log") -Append | Out-Null

function Ok([string]$text) { Write-Host ("  [OK] " + $text) -ForegroundColor Green }
function Warn([string]$text) { Write-Host ("  [!]  " + $text) -ForegroundColor Yellow }
function Invoke-Part([string]$title, [scriptblock]$action) {
  Write-Host ""; Write-Host ("== " + $title)
  try { & $action } catch { Warn ($title + ": " + $_.Exception.Message) }
}
function Add-Inf([string]$inf) {
  & "$env:SystemRoot\System32\pnputil.exe" /add-driver $inf /install | Out-Host
  # 259 — драйвер уже есть, 3010 — нужна перезагрузка.
  if ($LASTEXITCODE -notin 0, 259, 3010) { throw "pnputil вернул код $LASTEXITCODE" }
}

Invoke-Part "Драйвер чекового принтера (Xprinter XP-80 / XP-58)" {
  Add-Inf (Join-Path $drivers "receipt\xpposv6.inf")
  foreach ($n in "Xprinter XP-80", "Xprinter XP-58") { Add-PrinterDriver -Name $n }
  Ok "установлен"
}

Invoke-Part "Драйвер принтера этикеток (Xprinter). Если Windows спросит, нажмите «Установить»" {
  $exe = Join-Path $drivers "label\ExpressDelivery_11.5.0.exe"
  if ((Get-AuthenticodeSignature -LiteralPath $exe).Status -ne "Valid") { throw "подпись файла драйвера не прошла проверку, пропущен" }
  $out = Join-Path $env:ProgramData "StoreGo\label-driver"
  New-Item -ItemType Directory -Force -Path $out | Out-Null
  # Путь без кавычек и первым: с кавычками распаковщик Seagull молча выходит с кодом 0. Пробелов в пути нет.
  Start-Process -FilePath $exe -ArgumentList $out, "/x" -Wait
  if (-not (Test-Path (Join-Path $out "Xprinter.inf"))) { throw "драйвер не распаковался" }
  Add-Inf (Join-Path $out "Xprinter.inf")
  Ok "установлен"
}

# Windows обычно сама создаёт принтер после установки драйвера. Если модель не совпала буква в букву (XP-80T и XP-80),
# создаём его сами: порт USB00x берётся из имени подключённого устройства.
Invoke-Part "Подключённые принтеры" {
  Start-Sleep -Seconds 5
  $devices = @(Get-PnpDevice -PresentOnly -ErrorAction SilentlyContinue | Where-Object { $_.InstanceId -like "USBPRINT\*" })
  if ($devices.Count -eq 0) { Warn "USB-принтеры не найдены. Подключите, включите и запустите ПРИНТЕРЫ.cmd с флешки." }
  foreach ($d in $devices) {
    $port = ($d.InstanceId -split "&")[-1]
    $model = ($d.InstanceId -split "\\")[1]
    $exists = @(Get-Printer | Where-Object { $_.PortName -eq $port })
    if ($exists.Count) { Ok ("" + $exists[0].Name + " уже есть (" + $port + ")"); continue }
    # Этикеточные модели Xprinter: три-четыре цифры и буква (XP-365B, XP-D365B, XP-TT426B). Чековые: 80, 58.
    if ($model -match "XP-?((?:DT|TT|D|T|H|G|P)?\d{3,4}[BE])") {
      $driver = "Xprinter XP-" + $Matches[1].ToUpper()
      $name = "StoreGo Этикетки"
      try { Add-PrinterDriver -Name $driver } catch { $driver = "Xprinter XP-D365B"; Add-PrinterDriver -Name $driver }
    } elseif ($model -match "58") { $driver = "Xprinter XP-58"; $name = "StoreGo Чеки" }
    elseif ($model -match "80|POS|receipt") { $driver = "Xprinter XP-80"; $name = "StoreGo Чеки" }
    else { Warn ("Неизвестная модель " + $model + " (" + $port + "): добавьте вручную в «Принтеры и сканеры»."); continue }
    if (Get-Printer -Name $name -ErrorAction SilentlyContinue) { $name = $name + " " + $port }
    Add-Printer -Name $name -DriverName $driver -PortName $port
    Ok ($name + ": " + $driver + ", " + $port)
  }
}

if (-not $PrintersOnly) {
  Invoke-Part "Доступ с телефона по Wi-Fi магазина (брандмауэр)" {
    Get-NetFirewallRule -Name "StoreGo" -ErrorAction SilentlyContinue | Remove-NetFirewallRule
    New-NetFirewallRule -Name "StoreGo" -DisplayName "StoreGo" -Direction Inbound -Action Allow -Protocol TCP -LocalPort $AppPort -RemoteAddress LocalSubnet -Program (Join-Path $Dir "runtime\node\node.exe") | Out-Null
    Ok "разрешено только из локальной сети"
  }
  Invoke-Part "Питание: компьютер и экран не засыпают" {
    foreach ($a in "standby-timeout-ac", "hibernate-timeout-ac", "monitor-timeout-ac") { & "$env:SystemRoot\System32\powercfg.exe" /change $a 0 }
    Ok "сон отключён (при питании от сети)"
  }
}
Stop-Transcript | Out-Null
Start-Sleep -Seconds 3
