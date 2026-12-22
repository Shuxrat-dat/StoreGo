import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { stamp } from "../ops/lib";
import { installCmd, latestRelease, OFFLINE_FILES, sedText } from "./installer-lib";

// Автономный установщик release/StoreGo-Setup-Full-<дата>.exe: программа + node_modules + портативный Node.js + портативный
// PostgreSQL, Docker и интернет на моноблоке не нужны. Нужна Windows (IExpress) и интернет на этом компьютере (npm ci).
// Подготовка (один раз): скачать в одну папку два архива и указать её: npm run installer:offline -- --runtime-dir <папка>
//   node-v24.22.1-win-x64.zip            https://nodejs.org/dist/v24.22.1/node-v24.22.1-win-x64.zip
//   postgresql-16.15-5-windows-x64-binaries.zip   https://get.enterprisedb.com/postgresql/postgresql-16.15-5-windows-x64-binaries.zip
// Контрольные суммы ниже сверяются перед сборкой. Сумма Node.js совпадает с официальной (SHASUMS256.txt на nodejs.org);
// у EnterpriseDB суммы на странице загрузки нет, значение зафиксировано при первой загрузке 24.10.2026.
export const NODE_ZIP = { name: "node-v24.22.1-win-x64.zip", sha256: "d2046d28c2c3dcd211ac5145c0bf30e2047ef9dfb306693c8c6e2eccd8b95fa5" };
export const PG_ZIP = { name: "postgresql-16.15-5-windows-x64-binaries.zip", sha256: "43bb45f173a6f08cf1d29a97a6d8deb119e8e8093a24c00d2d1001a0ccaa8281" };
const BOM = Buffer.from([0xef, 0xbb, 0xbf]);
const PG_KEEP = ["bin", "lib", "share", "server_license.txt"];
const VC_DLLS = ["vcruntime140.dll", "vcruntime140_1.dll", "msvcp140.dll"];

const sha256 = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex");
const sleep = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function sh(cmd: string, args: string[], cwd?: string) {
  const r = spawnSync(cmd, args, { cwd, stdio: "inherit", shell: cmd.endsWith(".cmd") });
  if (r.status !== 0) throw new Error(`Команда не удалась: ${cmd} ${args.join(" ")}`);
}

function main() {
  if (process.platform !== "win32") throw new Error("Установщик .exe собирается только в Windows.");
  const root = process.cwd();
  const sys32 = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32");
  const tar = path.join(sys32, "tar.exe");
  const iexpress = path.join(sys32, "iexpress.exe");

  const argAfter = (flag: string) => (process.argv.includes(flag) ? process.argv[process.argv.indexOf(flag) + 1] : undefined);
  const runtimeDir = argAfter("--runtime-dir") ?? process.env.STOREGO_RUNTIME_DIR;
  if (!runtimeDir) throw new Error(`Укажите папку с архивами: --runtime-dir <папка> (нужны ${NODE_ZIP.name} и ${PG_ZIP.name}, ссылки в начале scripts/installer/build-offline.ts).`);
  for (const z of [NODE_ZIP, PG_ZIP]) {
    const file = path.join(runtimeDir, z.name);
    if (!existsSync(file)) throw new Error(`Нет файла ${file}.`);
    if (sha256(file) !== z.sha256) throw new Error(`Контрольная сумма ${z.name} не совпала: файл повреждён или заменён. Сборка остановлена.`);
  }

  const archive = argAfter("--archive") ?? (() => {
    const name = latestRelease(existsSync("release") ? readdirSync("release") : []);
    return name ? path.join("release", name) : undefined;
  })();
  if (!archive || !existsSync(archive)) throw new Error("Нет релиза. Сначала выполните npm run release.");

  const final = path.resolve("release", `StoreGo-Setup-Full-${stamp()}.exe`);
  const stage = mkdtempSync(path.join(tmpdir(), "storego-full-"));
  if (/\s/.test(stage)) throw new Error(`Во временном пути есть пробелы (${stage}).`);
  const app = path.join(stage, "app");
  mkdirSync(app);

  console.log("1/6 Распаковка релиза");
  sh(tar, ["-xzf", path.resolve(archive), "-C", app]);

  console.log("2/6 node_modules (npm ci без dev-пакетов + tsx; нужен интернет)");
  // tsx запускает скрипты программы (запуск, копии, владелец), поэтому в копии package.json он переносится из dev в обычные зависимости.
  const stagePkgFile = path.join(app, "package.json");
  const stagePkg = JSON.parse(readFileSync(stagePkgFile, "utf8")) as { dependencies: Record<string, string>; devDependencies: Record<string, string> };
  if (!stagePkg.devDependencies.tsx) throw new Error("В package.json нет tsx в devDependencies.");
  stagePkg.dependencies.tsx = stagePkg.devDependencies.tsx;
  delete stagePkg.devDependencies.tsx;
  writeFileSync(stagePkgFile, JSON.stringify(stagePkg, null, 2));
  sh("npm.cmd", ["install", "--omit=dev", "--no-audit", "--no-fund"], app);
  if (!existsSync(path.join(app, "node_modules", "tsx", "dist", "cli.mjs"))) throw new Error("tsx не установился в node_modules.");
  // Фото товаров (T28) обрабатывает sharp; его библиотека для Windows x64 ставится отдельным пакетом и без неё загрузка фото падает.
  if (!existsSync(path.join(app, "node_modules", "@img", "sharp-win32-x64"))) throw new Error("sharp для Windows x64 не установился в node_modules.");

  console.log("3/6 Node.js и PostgreSQL");
  const unpack = path.join(stage, "unpack");
  mkdirSync(unpack);
  const runtime = path.join(app, "runtime");
  mkdirSync(runtime);
  sh(tar, ["-xf", path.join(runtimeDir, NODE_ZIP.name), "-C", unpack]);
  renameSync(path.join(unpack, NODE_ZIP.name.replace(/\.zip$/, "")), path.join(runtime, "node"));
  sh(tar, ["-xf", path.join(runtimeDir, PG_ZIP.name), "-C", unpack]);
  const pgOut = path.join(runtime, "pgsql");
  mkdirSync(pgOut);
  for (const item of PG_KEEP) cpSync(path.join(unpack, "pgsql", item), path.join(pgOut, item), { recursive: true });
  const missingDll: string[] = [];
  for (const dll of VC_DLLS) {
    const src = path.join(sys32, dll);
    if (existsSync(src)) copyFileSync(src, path.join(pgOut, "bin", dll));
    else missingDll.push(dll);
  }
  if (missingDll.length) console.warn(`Внимание: нет ${missingDll.join(", ")} в System32; PostgreSQL на чистом Windows может не запуститься.`);
  rmSync(unpack, { recursive: true, force: true });

  console.log("4/6 Упаковка в один архив");
  const full = path.join(stage, "storego-full.tar.gz");
  sh(tar, ["-czf", full, "-C", app, "."]);
  rmSync(app, { recursive: true, force: true });

  console.log("5/6 Сборка установщика (IExpress)");
  const ps1 = readFileSync(path.join(root, "scripts", "installer", "install-offline.ps1"));
  writeFileSync(path.join(stage, "install-offline.ps1"), ps1.subarray(0, 3).equals(BOM) ? ps1 : Buffer.concat([BOM, ps1]));
  writeFileSync(path.join(stage, "install.cmd"), installCmd("install-offline.ps1"));
  const out = path.join(stage, "StoreGo-Setup-Full.exe");
  const sed = path.join(stage, "storego.sed");
  writeFileSync(sed, sedText(stage, out, "StoreGo", OFFLINE_FILES), "latin1");
  const res = spawnSync(iexpress, ["/N", "/Q", sed], { stdio: "inherit" });
  if (res.error) throw res.error;
  let last = -1;
  for (let i = 0; i < 600; i++) {
    const size = existsSync(out) ? statSync(out).size : 0;
    if (size > 0 && size === last) break;
    last = size;
    sleep(1000);
  }
  if (!existsSync(out) || statSync(out).size < statSync(full).size * 0.9) throw new Error("Установщик не создан или неполный.");

  console.log("6/6 Готово");
  mkdirSync(path.dirname(final), { recursive: true });
  copyFileSync(out, final);
  // --keep-stage: оставить промежуточную папку (мастер и архив) для проверки мастера без запуска .exe.
  if (process.argv.includes("--keep-stage")) console.log(`Промежуточная папка: ${stage}`);
  else rmSync(stage, { recursive: true, force: true });
  console.log(`Установщик: ${path.relative(root, final)} (${(statSync(final).size / 1024 / 1024).toFixed(1)} МБ)\nИз релиза: ${path.basename(archive)}\nSHA-256: ${sha256(final)}`);
}

try {
  main();
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
}
