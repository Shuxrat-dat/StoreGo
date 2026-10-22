import "dotenv/config";
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { BACKUP_FILE_RE, dbConn, pgTool, run } from "./lib";

// Восстановление копии в НОВУЮ базу (рабочая БД никогда не перезаписывается).
//   npm run ops:restore                      — последняя копия -> pos_restore_check, показать число строк, удалить проверочную БД
//   npm run ops:restore -- <файл> --keep     — указанная копия, проверочную БД оставить
//   npm run ops:restore -- --db pos_restored — восстановить в новую БД с этим именем (должна не существовать)
const TABLES = ["tenants", "users", "products", "stock_balances", "purchases", "sales", "sale_items", "payments", "refunds", "shifts", "_prisma_migrations"];
const CHECK_DB = "pos_restore_check";

async function sql(conn: ReturnType<typeof dbConn>, database: string, query: string) {
  const r = await run(pgTool("psql", ["-d", database, "-v", "ON_ERROR_STOP=1", "-t", "-A", "-c", query], conn));
  if (r.code !== 0) throw new Error(r.stderr.trim().split("\n").slice(-2).join(" | "));
  return r.stdout.trim();
}

async function main() {
  const conn = dbConn();
  const args = process.argv.slice(2);
  const keep = args.includes("--keep");
  const dbIdx = args.indexOf("--db");
  const target = dbIdx >= 0 ? (args[dbIdx + 1] ?? "") : CHECK_DB;
  const fileArg = args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--db") ?? "latest";

  if (!/^[a-z][a-z0-9_]{2,40}$/.test(target)) throw new Error("Имя БД: латинские строчные буквы, цифры и _, от 3 до 41 символа.");
  if (target === conn.database || target === "postgres" || target.startsWith("template")) {
    throw new Error(`Нельзя восстанавливать в «${target}»: рабочая и служебные базы не перезаписываются.`);
  }

  let file = fileArg;
  if (fileArg === "latest") {
    const dir = path.resolve(process.env.BACKUP_DIR || "backups");
    const files = existsSync(dir) ? readdirSync(dir).filter((f) => BACKUP_FILE_RE.test(f)).sort() : [];
    if (files.length === 0) throw new Error(`В ${dir} нет копий pos-*.dump.`);
    file = path.join(dir, files[files.length - 1]);
  }
  if (!existsSync(file)) throw new Error(`Файл не найден: ${file}`);
  console.log(`Копия: ${file}\nВосстанавливаю в БД «${target}»…`);

  if (target === CHECK_DB) await sql(conn, "postgres", `DROP DATABASE IF EXISTS ${CHECK_DB}`);
  await sql(conn, "postgres", `CREATE DATABASE ${target}`).catch((e: Error) => {
    throw new Error(`Не удалось создать БД «${target}» (возможно, уже существует): ${e.message}`);
  });

  const restore = await run(pgTool("pg_restore", ["-d", target, "--exit-on-error"], conn), { stdinFile: file });
  if (restore.code !== 0) throw new Error(`pg_restore не удался: ${restore.stderr.trim().split("\n").slice(-3).join(" | ")}`);

  console.log("Число строк в восстановленной базе:");
  for (const table of TABLES) {
    const value = await sql(conn, target, `SELECT count(*) FROM "${table}"`).catch(() => "—");
    console.log(`  ${table.padEnd(20)} ${value}`);
  }

  if (target === CHECK_DB && !keep) {
    await sql(conn, "postgres", `DROP DATABASE ${CHECK_DB}`);
    console.log("Проверочная БД удалена. Восстановление работает.");
  } else {
    console.log(`БД «${target}» оставлена.`);
  }
}

main().catch((e: unknown) => {
  console.error("ОШИБКА восстановления:", e instanceof Error ? e.message : e);
  process.exit(1);
});
