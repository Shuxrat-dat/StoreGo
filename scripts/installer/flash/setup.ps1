# Установка StoreGo с флешки одной кнопкой (УСТАНОВИТЬ.cmd). Порядок: окно с данными магазина -> драйверы и настройки Windows
# (system.ps1, права администратора) -> программа и база (install-offline.ps1 -Auto) -> касса открывается сама.
# Работает под обычным пользователем: ярлыки и автозапуск попадают тому, кто запустил, а права нужны только system.ps1.
param(
  [string]$Dir = "C:\storego",
  [int]$AppPort = 3000,
  [int]$DbPort = 54330,
  [switch]$PrintersOnly,
  [switch]$FormTest
)
$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms, System.Drawing

function Done([int]$code) { Write-Host ""; Read-Host "Нажмите Enter, чтобы закрыть окно" | Out-Null; exit $code }

function New-OwnerForm {
  $form = New-Object System.Windows.Forms.Form -Property @{ Text = "StoreGo: установка"; ClientSize = "480,430"; StartPosition = "CenterScreen"; FormBorderStyle = "FixedDialog"; MaximizeBox = $false; TopMost = $true; Font = (New-Object System.Drawing.Font("Segoe UI", 11)) }
  $rows = @(@("store", "Название магазина"), @("name", "Имя владельца"), @("login", "Телефон +998XXXXXXXXX или email (это логин)"), @("pass", "Пароль, не короче 10 символов"), @("pass2", "Пароль ещё раз"))
  $y = 12
  foreach ($r in $rows) {
    $form.Controls.Add((New-Object System.Windows.Forms.Label -Property @{ Text = $r[1]; Left = 20; Top = $y; Width = 440; Height = 24 }))
    $box = New-Object System.Windows.Forms.TextBox -Property @{ Name = $r[0]; Left = 20; Top = ($y + 24); Width = 440 }
    if ($r[0] -like "pass*") { $box.UseSystemPasswordChar = $true }
    $form.Controls.Add($box)
    $y += 64
  }
  $err = New-Object System.Windows.Forms.Label -Property @{ Name = "err"; Left = 20; Top = $y; Width = 440; Height = 26; ForeColor = "Firebrick" }
  $ok = New-Object System.Windows.Forms.Button -Property @{ Name = "ok"; Text = "Установить"; Left = 20; Top = ($y + 30); Width = 440; Height = 44 }
  $form.Controls.AddRange(@($err, $ok))
  $form.AcceptButton = $ok
  $ok.Add_Click({
    $f = $this.FindForm(); $v = @{}
    foreach ($k in "store", "name", "login", "pass", "pass2") { $v[$k] = $f.Controls[$k].Text }
    $login = $v.login -replace "[\s()-]", ""
    $msg = ""
    if (-not $v.store.Trim()) { $msg = "Укажите название магазина" }
    elseif (-not $v.name.Trim()) { $msg = "Укажите имя владельца" }
    elseif ($login -notmatch "^\+998\d{9}$|^[^@\s]+@[^@\s]+\.[^@\s]+$") { $msg = "Логин: +998 и 9 цифр или email" }
    elseif ($v.pass.Length -lt 10) { $msg = "Пароль короче 10 символов" }
    elseif ($v.pass -cne $v.pass2) { $msg = "Пароли не совпадают" }
    $f.Controls["err"].Text = $msg
    if (-not $msg) { $f.Tag = @{ storeName = $v.store.Trim(); fullName = $v.name.Trim(); login = $login; password = $v.pass }; $f.DialogResult = "OK" }
  })
  return $form
}
if ($FormTest) { return New-OwnerForm }

Write-Host "StoreGo: установка" -ForegroundColor Cyan
$owner = $null
if (-not $PrintersOnly -and (-not (Test-Path (Join-Path $Dir ".env")) -or (Test-Path (Join-Path $Dir "owner-pending")))) {
  $form = New-OwnerForm
  if ($form.ShowDialog() -ne "OK") { Write-Host "Установка отменена, ничего не изменено."; Done 1 }
  $owner = $form.Tag
}

Write-Host "Драйверы и настройки Windows: нажмите «Да» в окне Windows, которое сейчас появится."
$sysArgs = @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File", ('"' + (Join-Path $PSScriptRoot "system.ps1") + '"'), "-Dir", ('"' + $Dir + '"'), "-AppPort", "$AppPort")
if ($PrintersOnly) { $sysArgs += "-PrintersOnly" }
try { Start-Process powershell.exe -Verb RunAs -Wait -ArgumentList $sysArgs }
catch { Write-Host "  [!]  Права не даны: драйверы не установлены. Программа поставится, драйверы можно добавить позже: ПРИНТЕРЫ.cmd" -ForegroundColor Yellow }

# Чек печатается без окна на принтер «по умолчанию», поэтому им должен быть чековый. Выбор хранится у пользователя Windows.
$receipt = Get-CimInstance Win32_Printer | Where-Object { $_.DriverName -match "XP-?(80|58)|POS-?(80|58)" } | Select-Object -First 1
if ($receipt) {
  Set-ItemProperty "HKCU:\Software\Microsoft\Windows NT\CurrentVersion\Windows" -Name LegacyDefaultPrinterMode -Value 1 -Type DWord
  Invoke-CimMethod -InputObject $receipt -MethodName SetDefaultPrinter | Out-Null
  Write-Host ("  [OK] Чеки печатает: " + $receipt.Name) -ForegroundColor Green
} else { Write-Host "  [!]  Чековый принтер не найден. Подключите его и запустите ПРИНТЕРЫ.cmd" -ForegroundColor Yellow }
if ($PrintersOnly) { Done 0 }

& (Join-Path $PSScriptRoot "install-offline.ps1") -Auto -Dir $Dir -AppPort $AppPort -DbPort $DbPort -Owner $owner
if ($LASTEXITCODE -ne 0) { Write-Host "Установка не закончена. Сфотографируйте это окно." -ForegroundColor Red; Done 1 }

$kassa = Join-Path ([Environment]::GetFolderPath("Desktop")) "StoreGo Касса.lnk"
if (Test-Path -LiteralPath $kassa) { Start-Process -FilePath $kassa }
Done 0
