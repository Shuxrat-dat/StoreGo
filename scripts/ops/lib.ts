import { spawn } from "node:child_process";
import { createReadStream, createWriteStream, readFileSync } from "node:fs";
import path from "node:path";

// Общий код скриптов запуска и резервных копий. Режим БД: DB_MODE=docker (по умолчанию, PostgreSQL в Docker Compose)
// или DB_MODE=native (PostgreSQL установлен на компьютере; инструменты в PATH или в PG_BIN_DIR).

export type DbConn = { host: string; port: string; user: string; password: string; database: string };
export type Spec = { cmd: string; args: string[]; env: NodeJS.ProcessEnv };
export type RunResult = { code: number; stdout: string; stderr: string };

export function dbConn(env: Record<string, string | undefined> = process.env): DbConn {
  const url = env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error("Не задан MIGRATION_DATABASE_URL в .env.");
  const u = new URL(url);
  return {
    host: u.hostname,
    port: u.port || "5432",
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    database: u.pathname.slice(1),
  };
}

export const dbMode = (env: Record<string, string | undefined> = process.env): "docker" | "native" => (env.DB_MODE === "native" ? "native" : "docker");

// Команда инструмента PostgreSQL для выбранного режима. Пароль передаётся окружением, не аргументами.
export function pgTool(tool: "pg_dump" | "pg_restore" | "psql", args: string[], conn: DbConn, env: Record<string, string | undefined> = process.env): Spec {
  if (dbMode(env) === "docker") {
    return { cmd: "docker", args: ["compose", "exec", "-T", "postgres", tool, "-U", conn.user, ...args], env: process.env };
  }
  const bin = env.PG_BIN_DIR ? path.join(env.PG_BIN_DIR, tool) : tool;
  return { cmd: bin, args: ["--host", conn.host, "--port", conn.port, "--username", conn.user, ...args], env: { ...process.env, PGPASSWORD: conn.password } };
}

// Запуск команды до завершения. stdin/stdout можно связать с файлами (копия БД идёт потоком, не через память).
export function run(spec: Spec, opts: { stdinFile?: string; stdoutFile?: string } = {}): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(spec.cmd, spec.args, { env: spec.env, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let fileDone = !opts.stdoutFile;
    let closeCode: number | null = null;
    const finish = () => {
      if (closeCode !== null && fileDone) resolve({ code: closeCode, stdout, stderr });
    };
    child.on("error", reject);
    child.stderr.on("data", (d: Buffer) => (stderr += d.toString()));
    if (opts.stdoutFile) {
      const out = createWriteStream(opts.stdoutFile);
      out.on("finish", () => {
        fileDone = true;
        finish();
      });
      out.on("error", reject);
      child.stdout.pipe(out);
    } else {
      child.stdout.on("data", (d: Buffer) => (stdout += d.toString()));
    }
    child.stdin.on("error", () => undefined);
    if (opts.stdinFile) createReadStream(opts.stdinFile).pipe(child.stdin);
    else child.stdin.end();
    child.on("close", (code) => {
      closeCode = code ?? 1;
      finish();
    });
  });
}

// Путь к исполняемому файлу пакета из node_modules (без npx и .cmd: работает одинаково на Windows и Linux).
export function binPath(pkg: string, bin: string): string {
  const dir = path.join(process.cwd(), "node_modules", pkg);
  const json = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8")) as { bin?: string | Record<string, string> };
  const rel = typeof json.bin === "string" ? json.bin : json.bin?.[bin];
  if (!rel) throw new Error(`В пакете ${pkg} нет команды ${bin}. Выполните npm ci.`);
  return path.join(dir, rel);
}

const pad = (n: number) => String(n).padStart(2, "0");
// 20261024-031500 (локальное время компьютера)
export function stamp(d = new Date()): string {
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

export const BACKUP_FILE_RE = /^pos-\d{8}-\d{6}\.dump$/;
