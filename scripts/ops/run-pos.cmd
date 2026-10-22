@echo off
rem Запуск кассы (приложение + уведомления). Задание Планировщика Windows "StoreGo POS" вызывает этот файл.
cd /d "%~dp0\..\.."
if not exist logs mkdir logs
node node_modules\tsx\dist\cli.mjs scripts\ops\start.ts >> logs\supervisor.log 2>&1
