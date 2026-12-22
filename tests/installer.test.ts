import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { INSTALLER_FILES, INSTALL_CMD, latestRelease, sedText } from "../scripts/installer/installer-lib";
import { collectExternalLinks, LINKS_FILE, packageOfTarget, restoreExternalLinks, writeLinksManifest } from "../scripts/ops/relink";

const win = process.platform === "win32";
const ps1Path = path.resolve("scripts", "installer", "install.ps1");

describe("установщик: сборка", () => {
  it("конфигурация IExpress перечисляет три файла и запускает install.cmd", () => {
    const sed = sedText("C:\\Temp\\stage", "C:\\Temp\\stage\\out.exe");
    expect(sed).toContain("TargetName=C:\\Temp\\stage\\out.exe");
    expect(sed).toContain("SourceFiles0=C:\\Temp\\stage\\");
    expect(sed).toContain("AppLaunched=cmd /c install.cmd");
    for (const [i, f] of INSTALLER_FILES.entries()) {
      expect(sed).toContain(`FILE${i}="${f}"`);
      expect(sed).toContain(`%FILE${i}%=`);
    }
    expect(sed).toContain("\r\n");
  });

  it("install.cmd запускает именно мастер из своей папки", () => {
    expect(INSTALL_CMD).toContain('-File "%~dp0install.ps1"');
    expect(INSTALL_CMD).toContain("-ExecutionPolicy Bypass");
  });

  it("берётся самый свежий релиз; чужие файлы игнорируются", () => {
    expect(latestRelease(["storego-20261023-232000.tar.gz", "storego-20261023-234247.tar.gz", "StoreGo-Setup-20261023-235148.exe", "x.tar.gz"])).toBe("storego-20261023-234247.tar.gz");
    expect(latestRelease([])).toBeNull();
  });
});

describe("мастер установки install.ps1", () => {
  it("не использует опасных приёмов: без Invoke-Expression и без отключения проверок", () => {
    const text = readFileSync(ps1Path, "utf8");
    expect(text).not.toMatch(/Invoke-Expression|\biex\b|DownloadString|Set-ExecutionPolicy|-Verb\s+RunAs/i);
    expect(text).toContain("-Check");
  });

  it("файл с BOM: без него Windows PowerShell 5.1 портит русские буквы и не разбирает скрипт", () => {
    expect([...readFileSync(ps1Path).subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  });

  (win ? it : it.skip)("разбирается PowerShell без ошибок синтаксиса", () => {
    const cmd = `$e=$null;$t=$null;[void][System.Management.Automation.Language.Parser]::ParseFile('${ps1Path}',[ref]$t,[ref]$e);if($e.Count){$e|ForEach-Object{$_.Message};exit 1}`;
    const r = spawnSync("powershell", ["-NoProfile", "-Command", cmd], { encoding: "utf8" });
    expect(r.stdout + r.stderr).toBe("");
    expect(r.status).toBe(0);
  });

  (win ? it : it.skip)("проверка компьютера (-Check): пробел в пути и отсутствие архива считаются проблемами, ничего не создаётся", () => {
    const dir = path.join(tmpdir(), "no such dir with spaces");
    const r = spawnSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", ps1Path, "-Check", "-Dir", dir, "-Archive", path.join(tmpdir(), "net-takogo-arhiva.tar.gz")], { encoding: "utf8" });
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("пробелы");
    expect(r.stdout).toContain("Нет архива программы");
    expect(existsSync(dir)).toBe(false);
  });
});

describe("ссылки .next/node_modules (relink)", () => {
  it("имя пакета берётся из цели ссылки, небезопасное отбрасывается", () => {
    expect(packageOfTarget("/a/AAAA EasyGo/StoreGo/node_modules/pg")).toBe("pg");
    expect(packageOfTarget("C:\\dev\\app\\node_modules\\@prisma\\client")).toBe("@prisma/client");
    expect(packageOfTarget("/x/node_modules/../etc")).toBeNull();
    expect(packageOfTarget("/x/no-modules/pg")).toBeNull();
  });

  it("ссылки собираются в список, пересоздаются на другой машине и не трогаются, если целы", () => {
    const dev = mkdtempSync(path.join(tmpdir(), "relink-dev-"));
    const shop = mkdtempSync(path.join(tmpdir(), "relink-shop-"));
    for (const root of [dev, shop]) {
      mkdirSync(path.join(root, "node_modules", "pg"), { recursive: true });
      mkdirSync(path.join(root, "node_modules", "@prisma", "client"), { recursive: true });
    }
    mkdirSync(path.join(dev, ".next", "node_modules", "@prisma"), { recursive: true });
    symlinkSync(path.join(dev, "node_modules", "pg"), path.join(dev, ".next", "node_modules", "pg-abc123"), "junction");
    symlinkSync(path.join(dev, "node_modules", "@prisma", "client"), path.join(dev, ".next", "node_modules", "@prisma", "client-def456"), "junction");

    expect(collectExternalLinks(dev)).toEqual({ "pg-abc123": "pg", "@prisma/client-def456": "@prisma/client" });
    expect(writeLinksManifest(dev)).toBe(2);

    // «на моноблоке»: есть только манифест и node_modules
    mkdirSync(path.join(shop, ".next"), { recursive: true });
    writeFileSync(path.join(shop, LINKS_FILE), readFileSync(path.join(dev, LINKS_FILE)));
    expect(restoreExternalLinks(shop)).toEqual({ created: 2, missing: [] });
    expect(lstatSync(path.join(shop, ".next", "node_modules", "pg-abc123")).isSymbolicLink()).toBe(true);
    expect(existsSync(path.join(shop, ".next", "node_modules", "@prisma", "client-def456"))).toBe(true);
    expect(restoreExternalLinks(shop)).toEqual({ created: 0, missing: [] });
  });

  it("если пакета нет в node_modules (не выполнен npm ci), он попадает в missing", () => {
    const shop = mkdtempSync(path.join(tmpdir(), "relink-miss-"));
    mkdirSync(path.join(shop, ".next"), { recursive: true });
    writeFileSync(path.join(shop, LINKS_FILE), JSON.stringify({ "pg-abc123": "pg" }));
    expect(restoreExternalLinks(shop)).toEqual({ created: 0, missing: ["pg"] });
  });

  it("без манифеста (старый релиз) ничего не делает", () => {
    expect(restoreExternalLinks(mkdtempSync(path.join(tmpdir(), "relink-none-")))).toEqual({ created: 0, missing: [] });
  });
});
