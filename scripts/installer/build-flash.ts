import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, cpSync, createReadStream, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

// Папка для флешки: одна кнопка УСТАНОВИТЬ.cmd ставит программу, базу и драйверы принтеров.
//   npm run installer:offline -- --runtime-dir <папка> --keep-stage      (печатает «Промежуточная папка: …»)
//   npm run installer:flash -- --stage <промежуточная папка> --drivers <папка> --out <папка на флешке>
// <папка драйверов>: receipt\ — распакованный драйвер чеков Xprinter (xpposv6.inf, .cat, amd64, i386, arm, arm64, dat);
// label\ExpressDelivery_11.5.0.exe — драйвер этикеток как есть с xprintertech.com. Лицензия Seagull не разрешает включать его в
// свой продукт, поэтому он лежит рядом исходным файлом. В Git драйверы не хранятся.
const BOM = Buffer.from([0xef, 0xbb, 0xbf]);
const arg = (flag: string) => {
  const value = process.argv.includes(flag) ? process.argv[process.argv.indexOf(flag) + 1] : undefined;
  if (!value) throw new Error(`Не указан параметр ${flag}.`);
  return path.resolve(value);
};
const sha256 = (file: string) =>
  new Promise<string>((resolve, reject) => {
    const h = createHash("sha256");
    createReadStream(file).on("data", (d) => h.update(d)).on("error", reject).on("end", () => resolve(h.digest("hex")));
  });

async function main() {
  const [stage, drivers, out] = [arg("--stage"), arg("--drivers"), arg("--out")];
  const archive = path.join(stage, "storego-full.tar.gz");
  for (const f of [archive, path.join(drivers, "receipt", "xpposv6.inf"), path.join(drivers, "label", "ExpressDelivery_11.5.0.exe")]) {
    if (!existsSync(f)) throw new Error(`Нет файла ${f}.`);
  }
  const files = path.join(out, "files");
  mkdirSync(files, { recursive: true });

  const src = path.join("scripts", "installer");
  for (const f of [path.join(src, "install-offline.ps1"), path.join(src, "flash", "setup.ps1"), path.join(src, "flash", "system.ps1")]) {
    const text = readFileSync(f);
    writeFileSync(path.join(files, path.basename(f)), text.subarray(0, 3).equals(BOM) ? text : Buffer.concat([BOM, text]));
  }
  const cmd = (extra: string) => ["@echo off", "chcp 65001 >nul", `powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0files\\setup.ps1"${extra}`, ""].join("\r\n");
  writeFileSync(path.join(out, "УСТАНОВИТЬ.cmd"), cmd(""));
  writeFileSync(path.join(out, "ПРИНТЕРЫ.cmd"), cmd(" -PrintersOnly"));
  const guide = readFileSync(path.join(src, "flash", "ИНСТРУКЦИЯ.txt"), "utf8").replace(/\r?\n/g, "\r\n");
  writeFileSync(path.join(out, "ИНСТРУКЦИЯ.txt"), Buffer.concat([BOM, Buffer.from(guide)]));
  cpSync(drivers, path.join(files, "drivers"), { recursive: true });

  const target = path.join(files, "storego-full.tar.gz");
  copyFileSync(archive, target);
  const [a, b] = await Promise.all([sha256(archive), sha256(target)]);
  if (a !== b) throw new Error("Архив на флешке отличается от исходного: флешка неисправна или отключена.");
  // Мастер сверяет сумму перед установкой: дешёвые флешки портят большие файлы.
  writeFileSync(`${target}.sha256`, b);
  const check = spawnSync(
    "powershell",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(files, "install-offline.ps1"), "-Check", "-Dir", "C:\\storego-check", "-Archive", target, "-AppPort", "3999", "-DbPort", "54399"],
    { encoding: "utf8" },
  );
  if (check.status !== 0) throw new Error(`Мастер на флешке не прошёл проверку:\n${check.stdout}${check.stderr}`);
  console.log(`Готово: ${out}\nSHA-256 архива: ${b}`);
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
