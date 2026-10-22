@echo off
rem Ночная резервная копия БД. Задание Планировщика Windows "StoreGo Backup" вызывает этот файл.
cd /d "%~dp0\..\.."
if not exist logs mkdir logs
node node_modules\tsx\dist\cli.mjs scripts\ops\backup.ts >> logs\backup.log 2>&1
