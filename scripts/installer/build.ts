import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { stamp } from "../ops/lib";
import { INSTALL_CMD, latestRelease, sedText } from "./installer-lib";

// Собирает установщик release/StoreGo-Setup-<дата>.exe из последнего релиза (npm run release) и мастера install.ps1.
// Нужна Windows (встроенный IExpress). Запуск: npm run installer [-- --archive release/storego-….tar.gz]
const BOM = Buffer.from([0xef, 0xbb, 0xbf]);

function sleep(ms: number) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function main() {
  if (process.platform !== "win32") throw new Error("Установщик .exe собирается только в Windows (IExpress).");
  const iexpress = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "iexpress.exe");
  if (!existsSync(iexpress)) throw new Error("Не найден iexpress.exe (входит в Windows).");

  const idx = process.argv.indexOf("--archive");
  const archive = idx >= 0 ? process.argv[idx + 1] : (() => {
    const name = latestRelease(existsSync("release") ? readdirSync("release") : []);
    return name ? path.join("release", name) : undefined;
  })();
  if (!archive || !existsSync(archive)) throw new Error("Нет релиза. Сначала выполните npm run release.");

  // IExpress не справляется с пробелами в путях: собираем во временной папке, готовый файл копируем в release.
  const final = path.resolve("release", `StoreGo-Setup-${stamp()}.exe`);
  const stage = mkdtempSync(path.join(tmpdir(), "storego-setup-"));
  if (/\s/.test(stage)) throw new Error(`Во временном пути есть пробелы (${stage}): IExpress с ним не работает.`);
  const out = path.join(stage, "StoreGo-Setup.exe");

  // Windows PowerShell 5.1 читает файл с русскими буквами правильно только с BOM.
  const ps1 = readFileSync(path.join("scripts", "installer", "install.ps1"));
  writeFileSync(path.join(stage, "install.ps1"), ps1.subarray(0, 3).equals(BOM) ? ps1 : Buffer.concat([BOM, ps1]));
  writeFileSync(path.join(stage, "install.cmd"), INSTALL_CMD);
  copyFileSync(archive, path.join(stage, "storego.tar.gz"));
  const sed = path.join(stage, "storego.sed");
  writeFileSync(sed, sedText(stage, out), "latin1");

  const res = spawnSync(iexpress, ["/N", "/Q", sed], { stdio: "inherit" });
  if (res.error) throw res.error;

  // IExpress может вернуть управление раньше, чем допишет файл: ждём, пока размер перестанет расти.
  let last = -1;
  for (let i = 0; i < 120; i++) {
    const size = existsSync(out) ? statSync(out).size : 0;
    if (size > 0 && size === last) break;
    last = size;
    sleep(1000);
  }
  if (!existsSync(out) || statSync(out).size < statSync(archive).size * 0.9) throw new Error("Установщик не создан или неполный.");
  mkdirSync(path.dirname(final), { recursive: true });
  copyFileSync(out, final);
  rmSync(stage, { recursive: true, force: true });

  const sha = createHash("sha256").update(readFileSync(final)).digest("hex");
  console.log(`Установщик: ${path.relative(process.cwd(), final)} (${(statSync(final).size / 1024 / 1024).toFixed(1)} МБ)\nИз релиза: ${path.basename(archive)}\nSHA-256: ${sha}`);
}

try {
  main();
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
}
