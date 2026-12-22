import "dotenv/config";
import { existsSync, mkdirSync, readdirSync, renameSync, statSync, unlinkSync } from "node:fs";
import path from "node:path";
import { BACKUP_FILE_RE, dbConn, pgTool, run, stamp } from "./lib";

// Резервная копия БД: pg_dump в формате custom в BACKUP_DIR (по умолчанию ./backups), файл pos-ГГГГММДД-ЧЧММСС.dump.
// Копия пишется во временный файл, проверяется (pg_restore --list) и только потом получает своё имя.
// Хранятся BACKUP_KEEP последних копий (по умолчанию 14); удаляются только файлы с таким именем в этой папке.
async function main() {
  const conn = dbConn();
  const dir = path.resolve(process.env.BACKUP_DIR || "backups");
  const keep = Math.max(1, Number(process.env.BACKUP_KEEP) || 14);
  mkdirSync(dir, { recursive: true });

  const name = `pos-${stamp()}.dump`;
  const final = path.join(dir, name);
  const partial = `${final}.partial`;

  const dump = await run(pgTool("pg_dump", ["-Fc", "-d", conn.database], conn), { stdoutFile: partial });
  if (dump.code !== 0 || !existsSync(partial) || statSync(partial).size === 0) {
    if (existsSync(partial)) unlinkSync(partial);
    throw new Error(`pg_dump не удался (код ${dump.code}): ${dump.stderr.trim().split("\n").slice(-3).join(" | ")}`);
  }
  const check = await run(pgTool("pg_restore", ["--list"], conn), { stdinFile: partial });
  if (check.code !== 0) {
    unlinkSync(partial);
    throw new Error(`Копия не прошла проверку pg_restore --list: ${check.stderr.trim().split("\n").slice(-2).join(" | ")}`);
  }
  renameSync(partial, final);

  const files = readdirSync(dir).filter((f) => BACKUP_FILE_RE.test(f)).sort().reverse();
  for (const old of files.slice(keep)) unlinkSync(path.join(dir, old));

  const mb = (statSync(final).size / 1024 / 1024).toFixed(2);
  console.log(`[${new Date().toISOString()}] Копия создана: ${final} (${mb} МБ). Хранится копий: ${Math.min(files.length, keep)}.`);
}

main().catch((e: unknown) => {
  console.error(`[${new Date().toISOString()}] ОШИБКА резервной копии:`, e instanceof Error ? e.message : e);
  process.exit(1);
});
