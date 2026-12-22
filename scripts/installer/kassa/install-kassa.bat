@echo off
rem StoreGo: shortcuts for the store PC (cash desk and owner cabinet). Double-click to run.
rem Extra options are passed to install-kassa.ps1, e.g.: install-kassa.bat -Autostart
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-kassa.ps1" %*
