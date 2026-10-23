@echo off
rem Запуск кассы (приложение + уведомления). Задание Планировщика Windows "StoreGo POS" вызывает этот файл.
cd /d "%~dp0\..\.."
if not exist logs mkdir logs
rem Автономная установка: Node.js берётся из runtime\node, иначе из PATH.
set "NODE=node"
if exist "runtime\node\node.exe" set "NODE=%CD%\runtime\node\node.exe"
"%NODE%" node_modules\tsx\dist\cli.mjs scripts\ops\start.ts >> logs\supervisor.log 2>&1
