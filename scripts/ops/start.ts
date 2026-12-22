import "dotenv/config";
import { spawn, type ChildProcess } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, renameSync, statSync } from "node:fs";
import { networkInterfaces } from "node:os";
import path from "node:path";
import { Client } from "pg";
import { binPath, dbMode, run } from "./lib";
import { bringUpEmbedded, isEmbedded, stopCluster } from "./native-db";
import { restoreExternalLinks } from "./relink";

// Запуск на компьютере магазина (npm run ops:start). Порядок: база данных -> миграции -> приложение и рабочий процесс
// уведомлений (если задан бот). Упавший процесс перезапускается с нарастающей паузой. Логи — в logs/.
// Остановка: Ctrl+C (останавливаются только процессы, запущенные этим скриптом).
const HOST = process.env.HOST || "0.0.0.0";
const PORT = process.env.PORT || "3000";
const LOG_LIMIT = 10 * 1024 * 1024;
const log = (msg: string) => console.log(`[${new Date().toISOString()}] ${msg}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let stopping = false;
const children = new Set<ChildProcess>();

function openLog(name: string) {
  mkdirSync("logs", { recursive: true });
  const file = path.join("logs", `${name}.log`);
  if (existsSync(file) && statSync(file).size > LOG_LIMIT) renameSync(file, `${file}.1`);
  return createWriteStream(file, { flags: "a" });
}

async function waitDb(): Promise<void> {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error("Не задан MIGRATION_DATABASE_URL в .env.");
  for (let attempt = 1; attempt <= 60; attempt++) {
    const db = new Client({ connectionString: url, connectionTimeoutMillis: 3000 });
    try {
      await db.connect();
      await db.query("SELECT 1");
      await db.end();
      return;
    } catch {
      await db.end().catch(() => undefined);
      if (attempt === 1) log("Жду базу данных…");
      await sleep(2000);
    }
  }
  throw new Error("База данных не отвечает за 2 минуты. Проверьте Docker/PostgreSQL.");
}

// Процесс под присмотром: при завершении запускается снова. Если проработал больше минуты — пауза сбрасывается.
async function supervise(name: string, cmd: string, args: string[]) {
  const out = openLog(name);
  let delay = 2000;
  while (!stopping) {
    const startedAt = Date.now();
    const child = spawn(cmd, args, { env: { ...process.env, NODE_ENV: "production" }, stdio: ["ignore", "pipe", "pipe"] });
    children.add(child);
    child.stdout.pipe(out, { end: false });
    child.stderr.pipe(out, { end: false });
    log(`${name}: запущен (pid ${child.pid})`);
    const code = await new Promise<number | null>((resolve) => child.on("close", resolve));
    children.delete(child);
    if (stopping) return;
    delay = Date.now() - startedAt > 60_000 ? 2000 : Math.min(delay * 2, 30_000);
    log(`${name}: завершился (код ${code}); перезапуск через ${Math.round(delay / 1000)} с`);
    await sleep(delay);
  }
}

async function waitHealth(): Promise<void> {
  for (let i = 0; i < 60 && !stopping; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/api/health`);
      if (res.ok) return;
    } catch {
      /* ещё не поднялось */
    }
    await sleep(1000);
  }
  throw new Error("Приложение не ответило на /api/health за минуту. См. logs/app.log.");
}

function lanAddresses(): string[] {
  const out: string[] = [];
  for (const list of Object.values(networkInterfaces())) {
    for (const i of list ?? []) if (i.family === "IPv4" && !i.internal) out.push(i.address);
  }
  return out;
}

// Программа уже работает (ярлык в «Автозагрузке», задание Планировщика или повторный щелчок): второй экземпляр не запускаем,
// иначе второй сервер упрётся в занятый порт, а второй worker будет дублировать опрос Telegram.
async function alreadyRunning(): Promise<boolean> {
  try {
    const res = await fetch(`http://127.0.0.1:${PORT}/api/health`, { signal: AbortSignal.timeout(3000) });
    return res.ok;
  } catch {
    return false;
  }
}

async function main() {
  if (await alreadyRunning()) {
    log(`Программа уже работает: http://localhost:${PORT}. Второй запуск не нужен.`);
    return;
  }
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => {
      stopping = true;
      log("Останавливаю…");
      for (const c of children) c.kill();
      if (isEmbedded()) stopCluster();
      setTimeout(() => process.exit(0), 1500).unref();
    });
  }

  if (dbMode() === "docker") {
    log("База данных: docker compose up -d postgres");
    const up = await run({ cmd: "docker", args: ["compose", "up", "-d", "postgres"], env: process.env });
    if (up.code !== 0) throw new Error(`docker compose не запустил базу: ${up.stderr.trim().split("\n").slice(-2).join(" | ")}`);
  }
  if (isEmbedded()) await bringUpEmbedded(process.env, log);
  await waitDb();
  log("База данных отвечает. Применяю миграции…");
  const migrate = await run({ cmd: process.execPath, args: [binPath("prisma", "prisma"), "migrate", "deploy"], env: process.env });
  if (migrate.code !== 0) throw new Error(`Миграции не применились: ${(migrate.stderr || migrate.stdout).trim().split("\n").slice(-3).join(" | ")}`);
  log("Миграции применены.");

  if (!existsSync(path.join(".next", "BUILD_ID"))) throw new Error("Нет сборки (.next). Распакуйте релиз, собранный командой npm run release.");
  const links = restoreExternalLinks(process.cwd());
  if (links.missing.length) throw new Error(`Не хватает пакетов в node_modules: ${links.missing.join(", ")}. Выполните npm ci в папке программы.`);
  if (links.created) log(`Восстановлено ссылок на пакеты: ${links.created}`);

  const jobs = [supervise("app", process.execPath, [binPath("next", "next"), "start", "-p", PORT, "-H", HOST])];
  if (process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_BOT_USERNAME) {
    jobs.push(supervise("worker", process.execPath, [binPath("tsx", "tsx"), "scripts/notify-worker.ts"]));
  } else {
    log("Telegram не настроен (нет TELEGRAM_BOT_TOKEN/TELEGRAM_BOT_USERNAME): рабочий процесс уведомлений не запускается.");
  }

  await waitHealth();
  log(`Готово. Касса: http://localhost:${PORT}`);
  for (const ip of lanAddresses()) log(`С телефона в сети магазина: http://${ip}:${PORT}`);
  await Promise.all(jobs);
}

main().catch((e: unknown) => {
  console.error(`[${new Date().toISOString()}] ОШИБКА запуска:`, e instanceof Error ? e.message : e);
  for (const c of children) c.kill();
  process.exit(1);
});
