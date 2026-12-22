/* eslint-disable @typescript-eslint/no-require-imports -- Jest загружает этот файл как CommonJS */
// Готовит тестовую БД: создаёт её (если нет), выдаёт pos_app права на DML
// и применяет миграции под владельцем схемы.
const { execSync } = require("node:child_process");
const { Client } = require("pg");
const { getTestUrls } = require("./test-env.cjs");

module.exports = async function globalSetup() {
  const { dbName, ownerUrl, adminUrl } = getTestUrls();

  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  try {
    const { rowCount } = await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", [dbName]);
    if (!rowCount) await admin.query(`CREATE DATABASE "${dbName}"`);
  } finally {
    await admin.end();
  }

  // Повторяет docker/initdb/01-roles.sh для тестовой БД (права pos_app на новые таблицы).
  const owner = new Client({ connectionString: ownerUrl });
  await owner.connect();
  try {
    const { rows } = await owner.query("SELECT current_user AS u");
    const ownerName = rows[0].u;
    await owner.query("REVOKE CREATE ON SCHEMA public FROM PUBLIC");
    await owner.query("GRANT USAGE ON SCHEMA public TO pos_app");
    await owner.query(
      `ALTER DEFAULT PRIVILEGES FOR ROLE "${ownerName}" IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO pos_app`,
    );
  } finally {
    await owner.end();
  }

  execSync("npx prisma migrate deploy", {
    stdio: "inherit",
    env: { ...process.env, MIGRATION_DATABASE_URL: ownerUrl },
  });
};
