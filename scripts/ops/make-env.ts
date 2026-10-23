import { randomBytes } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";

// Создаёт боевой .env с случайными паролями и ключами. Существующий .env не перезаписывается.
// Секреты на экран не выводятся. Запуск: npm run ops:make-env [-- --port 5432] [--embedded]
// --embedded: PostgreSQL из папки runtime\pgsql (автономный установщик), порт по умолчанию 54330, Docker не нужен.
const hex = (bytes: number) => randomBytes(bytes).toString("hex");

function main() {
  if (existsSync(".env")) throw new Error(".env уже существует — ничего не изменено. Удалите или переименуйте его сами, если нужен новый.");
  const portIdx = process.argv.indexOf("--port");
  const embedded = process.argv.includes("--embedded");
  const port = portIdx >= 0 ? process.argv[portIdx + 1] : embedded ? "54330" : "5432";
  const host = embedded ? "127.0.0.1" : "localhost";
  if (!/^\d{2,5}$/.test(port ?? "")) throw new Error("Порт БД: число, например --port 5432.");

  const dbPassword = hex(24);
  const appPassword = hex(24);
  const lines = [
    "# Боевой .env магазина. Создан командой npm run ops:make-env. Никому не показывать, в Git не добавлять.",
    "APP_NAME=StoreGo",
    "",
    "# PostgreSQL. DB_MODE=docker — база в Docker Compose; native — PostgreSQL установлен на компьютере.",
    ...(embedded
      ? ["# Встроенная база (автономный установщик): PostgreSQL в runtime\\pgsql, данные в data\\pg. Копию data\\pg вручную не делайте: используйте npm run ops:backup.", "DB_MODE=native", "PG_BIN_DIR=runtime\\pgsql\\bin", "PG_DATA_DIR=data\\pg"]
      : ["DB_MODE=docker"]),
    "POSTGRES_USER=pos",
    `POSTGRES_PASSWORD=${dbPassword}`,
    "POSTGRES_DB=pos",
    `POSTGRES_PORT=${port}`,
    "POSTGRES_BIND=127.0.0.1",
    `APP_DB_PASSWORD=${appPassword}`,
    `DATABASE_URL=postgresql://pos_app:${appPassword}@${host}:${port}/pos`,
    `MIGRATION_DATABASE_URL=postgresql://pos:${dbPassword}@${host}:${port}/pos`,
    "",
    "# Приложение. HOST=0.0.0.0 — доступно по Wi-Fi магазина (телефон), 127.0.0.1 — только с этого компьютера.",
    "HOST=0.0.0.0",
    "PORT=3000",
    "ALLOW_REGISTRATION=false",
    "# Вход по http в закрытой сети магазина (риск принят, D40). Удалите строку, если настроен HTTPS.",
    "SESSION_COOKIE_SECURE=false",
    "",
    "# Резервные копии: папка (лучше на другом диске) и сколько последних хранить.",
    "BACKUP_DIR=backups",
    "BACKUP_KEEP=14",
    "",
    "# Telegram-отчёт (необязательно): токен бота от @BotFather и его имя.",
    "# TELEGRAM_BOT_TOKEN=",
    "# TELEGRAM_BOT_USERNAME=",
    `NOTIFY_CRON_KEY=${hex(24)}`,
    "",
  ];
  writeFileSync(".env", lines.join("\n"), { mode: 0o600 });
  console.log(".env создан (пароли и ключи сгенерированы, не показываются).");
  console.log("Дальше: npm run ops:start (сам запустит базу и применит миграции), затем в другом окне npm run owner:create.");
}

try {
  main();
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
}
