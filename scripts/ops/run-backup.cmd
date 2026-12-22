@echo off
rem Ночная резервная копия БД. Задание Планировщика Windows "StoreGo Backup" вызывает этот файл.
cd /d "%~dp0\..\.."
if not exist logs mkdir logs
rem Автономная установка: Node.js берётся из runtime\node, иначе из PATH.
set "NODE=node"
if exist "runtime\node\node.exe" set "NODE=%CD%\runtime\node\node.exe"
"%NODE%" node_modules\tsx\dist\cli.mjs scripts\ops\backup.ts >> logs\backup.log 2>&1
