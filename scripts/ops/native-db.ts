import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "pg";
import { dbConn, dbMode, run } from "./lib";

// Встроенная база: PostgreSQL лежит в папке программы (runtime\pgsql), данные в PG_DATA_DIR, Docker не нужен.
// Включается в .env: DB_MODE=native, PG_BIN_DIR=runtime\pgsql\bin, PG_DATA_DIR=data\pg (создаёт установщик, make-env --embedded).
// Если PG_DATA_DIR не задан, DB_MODE=native означает «PostgreSQL установлен на компьютере и запускается сам».
type Env = Record<string, string | undefined>;

export const isEmbedded = (env: Env = process.env): boolean => dbMode(env) === "native" && Boolean(env.PG_DATA_DIR);

const tool = (env: Env, name: string): string => (env.PG_BIN_DIR ? path.resolve(env.PG_BIN_DIR, name) : name);
const dataDir = (env: Env): string => path.resolve(env.PG_DATA_DIR ?? "data/pg");
const SAFE_IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;

// Параметры сервера: слушает только этот компьютер; скромная память для слабого моноблока.
// Часовой пояс обязательно UTC, как в образе Docker: Prisma передаёт время без пояса, и любой другой пояс сдвигает все записанные
// приложением даты (код привязки Telegram «истекал» сразу, смены и чеки получали неверное время). Местное время считается в запросах.
export function serverOptions(port: string): string {
  return `-p ${port} -c listen_addresses=127.0.0.1 -c max_connections=60 -c shared_buffers=128MB -c timezone=UTC`;
}

// Аргументы initdb. Пароль передаётся файлом (не в командной строке). ICU ru-RU нужен, чтобы поиск без учёта регистра
// и сортировка работали с кириллицей независимо от языка Windows.
export function initdbArgs(data: string, user: string, pwfile: string): string[] {
  return ["-D", data, "-U", user, "--pwfile", pwfile, "-E", "UTF8", "--locale-provider=icu", "--icu-locale=ru-RU", "--locale=C", "--auth=scram-sha-256"];
}

export function clusterExists(env: Env = process.env): boolean {
  return existsSync(path.join(dataDir(env), "PG_VERSION"));
}

export async function initCluster(env: Env = process.env): Promise<void> {
  const conn = dbConn(env);
  const data = dataDir(env);
  mkdirSync(path.dirname(data), { recursive: true });
  const tmp = mkdtempSync(path.join(tmpdir(), "storego-pw-"));
  const pwfile = path.join(tmp, "pw");
  try {
    writeFileSync(pwfile, conn.password, { mode: 0o600 });
    const res = await run({ cmd: tool(env, "initdb"), args: initdbArgs(data, conn.user, pwfile), env: process.env });
    if (res.code !== 0) throw new Error(`initdb не удался: ${(res.stderr || res.stdout).trim().split("\n").slice(-3).join(" | ")}`);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

const ctl = (env: Env, args: string[]) => spawnSync(tool(env, "pg_ctl"), args, { encoding: "utf8", env: process.env });
// pg_ctl start оставляет сервер работать в фоне, и тот наследует трубы вывода: пока они открыты, spawnSync не вернётся.
// Поэтому вывод не перехватывается, а причина ошибки ищется в logs/postgres.log.
const ctlDetached = (env: Env, args: string[]) => spawnSync(tool(env, "pg_ctl"), args, { stdio: "ignore", env: process.env });

export function isRunning(env: Env = process.env): boolean {
  return ctl(env, ["status", "-D", dataDir(env)]).status === 0;
}

export function startCluster(env: Env = process.env): void {
  if (isRunning(env)) return;
  const conn = dbConn(env);
  mkdirSync("logs", { recursive: true });
  const res = ctlDetached(env, ["start", "-D", dataDir(env), "-w", "-t", "90", "-l", path.resolve("logs", "postgres.log"), "-o", serverOptions(conn.port)]);
  if (res.status !== 0) throw new Error("pg_ctl не запустил базу PostgreSQL. Причина в logs/postgres.log.");
}

export function stopCluster(env: Env = process.env): void {
  if (isRunning(env)) ctlDetached(env, ["stop", "-D", dataDir(env), "-m", "fast", "-w", "-t", "60"]);
}

// База pos и роль приложения pos_app (то же, что docker/initdb/01-roles.sh). Можно вызывать повторно.
export async function ensureDatabaseAndRoles(env: Env = process.env): Promise<void> {
  const conn = dbConn(env);
  const appUrl = env.DATABASE_URL;
  if (!appUrl) throw new Error("Не задан DATABASE_URL в .env.");
  const appPassword = decodeURIComponent(new URL(appUrl).password);
  if (!SAFE_IDENT.test(conn.database) || !SAFE_IDENT.test(conn.user)) throw new Error("Имя базы и пользователя: только латинские буквы, цифры и _.");

  const admin = new Client({ host: conn.host, port: Number(conn.port), user: conn.user, password: conn.password, database: "postgres" });
  await admin.connect();
  try {
    const exists = await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", [conn.database]);
    if (exists.rowCount === 0) await admin.query(`CREATE DATABASE "${conn.database}" OWNER "${conn.user}"`);
  } finally {
    await admin.end();
  }

  const db = new Client({ host: conn.host, port: Number(conn.port), user: conn.user, password: conn.password, database: conn.database });
  await db.connect();
  try {
    const role = await db.query("SELECT 1 FROM pg_roles WHERE rolname = 'pos_app'");
    if (role.rowCount === 0) await db.query(`CREATE ROLE pos_app LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE PASSWORD ${db.escapeLiteral(appPassword)}`);
    await db.query("REVOKE CREATE ON SCHEMA public FROM PUBLIC");
    await db.query("GRANT USAGE ON SCHEMA public TO pos_app");
    await db.query(`ALTER DEFAULT PRIVILEGES FOR ROLE "${conn.user}" IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO pos_app`);
    await db.query("GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO pos_app");
  } finally {
    await db.end();
  }
}

// Полный подъём встроенной базы: данные (при первом запуске) -> сервер -> база и роли.
export async function bringUpEmbedded(env: Env = process.env, log: (m: string) => void = console.log): Promise<void> {
  if (!clusterExists(env)) {
    log("Встроенная база: создаю хранилище данных (первый запуск)…");
    await initCluster(env);
  }
  log("Встроенная база: запускаю PostgreSQL…");
  startCluster(env);
  await ensureDatabaseAndRoles(env);
}
