/* eslint-disable @typescript-eslint/no-require-imports -- Jest загружает этот файл как CommonJS */
// Общие настройки тестовой БД. Тесты НИКОГДА не работают с dev-БД:
// имя тестовой БД обязано оканчиваться на `_test`.
require("dotenv/config");

function swapDb(url, dbName) {
  const u = new URL(url);
  u.pathname = `/${dbName}`;
  return u.toString();
}

function getTestUrls() {
  const appUrl = process.env.TEST_DATABASE_URL;
  if (!appUrl) throw new Error("TEST_DATABASE_URL не задан (см. .env.example)");
  const dbName = new URL(appUrl).pathname.slice(1);
  if (!dbName.endsWith("_test")) {
    throw new Error(`Тестовая БД должна называться *_test, получено "${dbName}"`);
  }
  // Владелец схемы нужен для миграций и очистки; берём его из MIGRATION_DATABASE_URL.
  const ownerBase = process.env.TEST_MIGRATION_DATABASE_URL ?? process.env.MIGRATION_DATABASE_URL;
  if (!ownerBase) throw new Error("MIGRATION_DATABASE_URL не задан");
  return {
    dbName,
    appUrl,
    ownerUrl: swapDb(ownerBase, dbName),
    adminUrl: swapDb(ownerBase, "postgres"),
  };
}

module.exports = { getTestUrls };
