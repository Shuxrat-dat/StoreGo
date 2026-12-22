import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { installCmd, OFFLINE_FILES, sedText } from "../scripts/installer/installer-lib";
import { initdbArgs, isEmbedded, serverOptions } from "../scripts/ops/native-db";

const win = process.platform === "win32";
const offlinePs1 = path.resolve("scripts", "installer", "install-offline.ps1");
const baseEnv = { MIGRATION_DATABASE_URL: "postgresql://pos:x@127.0.0.1:54330/pos" };

describe("встроенная база PostgreSQL", () => {
  it("включается только при DB_MODE=native и заданном PG_DATA_DIR", () => {
    expect(isEmbedded({ ...baseEnv, DB_MODE: "native", PG_DATA_DIR: "data\\pg" })).toBe(true);
    expect(isEmbedded({ ...baseEnv, DB_MODE: "native" })).toBe(false); // PostgreSQL уже установлен на компьютере
    expect(isEmbedded({ ...baseEnv, DB_MODE: "docker", PG_DATA_DIR: "data\\pg" })).toBe(false);
    expect(isEmbedded({ ...baseEnv })).toBe(false);
  });

  it("сервер слушает только этот компьютер и использует заданный порт", () => {
    const opts = serverOptions("54330");
    expect(opts).toContain("-p 54330");
    expect(opts).toContain("listen_addresses=127.0.0.1");
    expect(opts).not.toContain("0.0.0.0");
    expect(opts).toContain("-c timezone=UTC"); // как в Docker: иначе Prisma сдвигает записанные даты
  });

  it("initdb: UTF-8, ICU ru-RU (поиск без учёта регистра для кириллицы), пароль файлом, а не в командной строке", () => {
    const args = initdbArgs("C:\\storego\\data\\pg", "pos", "C:\\Temp\\pw");
    expect(args).toEqual(expect.arrayContaining(["-E", "UTF8", "--locale-provider=icu", "--icu-locale=ru-RU", "--auth=scram-sha-256"]));
    expect(args).toContain("--pwfile");
    expect(args.join(" ")).not.toMatch(/--password|-W\b/);
  });
});

describe("make-env --embedded", () => {
  const tsx = path.resolve("node_modules", "tsx", "dist", "cli.mjs");
  const script = path.resolve("scripts", "ops", "make-env.ts");

  it("создаёт .env для встроенной базы: native, пути runtime, адрес 127.0.0.1, порт не 5432", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "mkenv-"));
    const r = spawnSync(process.execPath, [tsx, script, "--embedded"], { cwd: dir, encoding: "utf8" });
    expect(r.status).toBe(0);
    const env = readFileSync(path.join(dir, ".env"), "utf8");
    expect(env).toMatch(/^DB_MODE=native$/m);
    expect(env).toMatch(/^PG_BIN_DIR=runtime\\pgsql\\bin$/m);
    expect(env).toMatch(/^PG_DATA_DIR=data\\pg$/m);
    expect(env).toMatch(/^POSTGRES_PORT=54330$/m);
    expect(env).toMatch(/^DATABASE_URL=postgresql:\/\/pos_app:[0-9a-f]{48}@127\.0\.0\.1:54330\/pos$/m);
    expect(env).not.toMatch(/localhost/);
    expect(r.stdout).not.toMatch(/[0-9a-f]{48}/); // секреты на экран не выводятся
  });

  it("обычный режим по-прежнему docker", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "mkenv2-"));
    const r = spawnSync(process.execPath, [tsx, script], { cwd: dir, encoding: "utf8" });
    expect(r.status).toBe(0);
    const env = readFileSync(path.join(dir, ".env"), "utf8");
    expect(env).toMatch(/^DB_MODE=docker$/m);
    expect(env).toMatch(/^POSTGRES_PORT=5432$/m);
    expect(env).not.toMatch(/PG_DATA_DIR/);
  });
});

describe("автономный установщик: сборка и мастер", () => {
  it("IExpress-конфигурация содержит мастер и полный архив, install.cmd запускает именно мастер автономной установки", () => {
    const sed = sedText("C:\\Temp\\s", "C:\\Temp\\s\\out.exe", "StoreGo", OFFLINE_FILES);
    expect(sed).toContain('FILE1="install-offline.ps1"');
    expect(sed).toContain('FILE2="storego-full.tar.gz"');
    expect(installCmd("install-offline.ps1")).toContain('-File "%~dp0install-offline.ps1"');
    expect(installCmd().split("\r\n")).toHaveLength(4);
  });

  it("мастер: файл с BOM, без опасных приёмов, не требует Docker и Node.js на компьютере", () => {
    const buf = readFileSync(offlinePs1);
    expect([...buf.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const text = buf.toString("utf8");
    expect(text).not.toMatch(/Invoke-Expression|\biex\b|DownloadString|Set-ExecutionPolicy|-Verb\s+RunAs|winget/i);
    const code = text.split("\n").filter((l) => !l.trim().startsWith("#")).join("\n");
    expect(code).not.toMatch(/docker|npm\.cmd/i);
    expect(text).toContain("runtime\\node\\node.exe");
  });

  (win ? it : it.skip)("мастер разбирается PowerShell; проверка (-Check) находит проблемы и ничего не создаёт", () => {
    const parse = `$e=$null;$t=$null;[void][System.Management.Automation.Language.Parser]::ParseFile('${offlinePs1}',[ref]$t,[ref]$e);if($e.Count){$e|ForEach-Object{$_.Message};exit 1}`;
    const p = spawnSync("powershell", ["-NoProfile", "-Command", parse], { encoding: "utf8" });
    expect(p.stdout + p.stderr).toBe("");
    const dir = path.join(tmpdir(), "no such dir with spaces");
    const r = spawnSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", offlinePs1, "-Check", "-Dir", dir, "-Archive", path.join(tmpdir(), "net-takogo-arhiva.tar.gz")], { encoding: "utf8" });
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("пробелы");
    expect(r.stdout).toContain("Нет архива программы");
  });

  (win ? it : it.skip)("скрипты флешки: BOM есть, PowerShell их разбирает, распаковщик Seagull получает путь без кавычек", () => {
    for (const f of ["setup.ps1", "system.ps1"]) {
      const file = path.resolve("scripts", "installer", "flash", f);
      expect([...readFileSync(file).subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
      const parse = `$e=$null;$t=$null;[void][System.Management.Automation.Language.Parser]::ParseFile('${file}',[ref]$t,[ref]$e);$e|ForEach-Object{$_.Message}`;
      const p = spawnSync("powershell", ["-NoProfile", "-Command", parse], { encoding: "utf8" });
      expect(p.stdout + p.stderr).toBe("");
    }
    expect(readFileSync(path.join("scripts", "installer", "flash", "system.ps1"), "utf8")).toContain('-ArgumentList $out, "/x"');
  });

  it("cmd-файлы запуска берут Node.js из runtime, если он есть", () => {
    for (const f of ["run-pos.cmd", "run-backup.cmd"]) {
      const text = readFileSync(path.join("scripts", "ops", f), "utf8");
      expect(text).toContain('if exist "runtime\\node\\node.exe"');
      expect(text).toContain('"%NODE%" node_modules\\tsx\\dist\\cli.mjs');
    }
  });
});

// Настоящая проверка с PostgreSQL из runtime: выполняется только если указан STOREGO_PG_BIN (папка bin портативного PostgreSQL).
const pgBin = process.env.STOREGO_PG_BIN;
(pgBin ? describe : describe.skip)("встроенная база: настоящий кластер (STOREGO_PG_BIN)", () => {
  it("создаёт кластер, запускается, создаёт базу и роль приложения, поиск по кириллице работает, останавливается", async () => {
    const { bringUpEmbedded, stopCluster, isRunning } = await import("../scripts/ops/native-db");
    const { Client } = await import("pg");
    const dir = mkdtempSync(path.join(tmpdir(), "embedded-"));
    const cwd = process.cwd();
    const port = "54377";
    const env = {
      DB_MODE: "native",
      PG_BIN_DIR: pgBin,
      PG_DATA_DIR: path.join(dir, "data", "pg"),
      MIGRATION_DATABASE_URL: `postgresql://pos:test-pw-123@127.0.0.1:${port}/pos`,
      DATABASE_URL: `postgresql://pos_app:app-pw-456@127.0.0.1:${port}/pos`,
    };
    process.chdir(dir);
    try {
      await bringUpEmbedded(env, () => undefined);
      await bringUpEmbedded(env, () => undefined); // повторный вызов безопасен
      expect(isRunning(env)).toBe(true);
      const db = new Client({ connectionString: env.MIGRATION_DATABASE_URL });
      await db.connect();
      const r = await db.query("SELECT 'Молоко ПРОСТОКВАША' ILIKE '%молоко%' AS ok");
      expect(r.rows[0].ok).toBe(true);
      await db.end();
      const app = new Client({ connectionString: env.DATABASE_URL });
      await app.connect();
      expect((await app.query("SELECT current_user AS u")).rows[0].u).toBe("pos_app");
      await app.end();
    } finally {
      stopCluster(env);
      process.chdir(cwd);
    }
    expect(isRunning(env)).toBe(false);
  }, 120_000);
});
