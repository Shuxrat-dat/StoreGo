import { readFileSync } from "node:fs";
import path from "node:path";
import {
  appPort,
  browserArgs,
  browserCandidates,
  encodePowerShell,
  fileUrl,
  findBrowser,
  joinArgs,
  launcherUrl,
  shortcutPlan,
  shortcutScript,
} from "../scripts/ops/shortcut-lib";

const env = { ProgramFiles: "C:\\Program Files", "ProgramFiles(x86)": "C:\\Program Files (x86)", LOCALAPPDATA: "C:\\Users\\Кассир\\AppData\\Local", PORT: "3000" };
const chromePf = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";

describe("поиск браузера для окна кассы", () => {
  it("Chrome предпочтительнее Edge; без Chrome берётся Edge; без обоих — null", () => {
    expect(findBrowser(env, (f) => f === chromePf)).toEqual({ kind: "chrome", exe: chromePf });
    expect(findBrowser(env, (f) => f === chromePf || f === edge)?.kind).toBe("chrome");
    expect(findBrowser(env, (f) => f === edge)).toEqual({ kind: "edge", exe: edge });
    expect(findBrowser(env, () => false)).toBeNull();
  });

  it("проверяются обычные места установки, включая профиль пользователя", () => {
    const exes = browserCandidates(env).map((b) => b.exe);
    expect(exes).toEqual(expect.arrayContaining([chromePf, edge, "C:\\Users\\Кассир\\AppData\\Local\\Google\\Chrome\\Application\\chrome.exe"]));
    expect(browserCandidates({}).length).toBeGreaterThanOrEqual(4);
  });
});

describe("адрес страницы-заставки и порт", () => {
  it("путь Windows превращается в file:// с кодированием пробелов и кириллицы", () => {
    expect(fileUrl("C:\\storego\\scripts\\ops\\launch.html")).toBe("file:///C:/storego/scripts/ops/launch.html");
    expect(fileUrl("D:\\Моя касса\\StoreGo 1\\launch.html")).toBe("file:///D:/%D0%9C%D0%BE%D1%8F%20%D0%BA%D0%B0%D1%81%D1%81%D0%B0/StoreGo%201/launch.html");
    expect(launcherUrl("C:\\storego\\scripts\\ops\\launch.html", "3010")).toBe("file:///C:/storego/scripts/ops/launch.html?port=3010");
  });

  it("порт берётся из окружения, неверное значение заменяется на 3000", () => {
    expect(appPort({ PORT: "3010" })).toBe("3010");
    expect(appPort({})).toBe("3000");
    expect(appPort({ PORT: "abc" })).toBe("3000");
    expect(appPort({ PORT: "99999999" })).toBe("3000");
  });
});

describe("аргументы браузера и ярлыки", () => {
  const args = browserArgs({ url: "file:///C:/storego/scripts/ops/launch.html?port=3000", profileDir: "C:\\Users\\Кассир\\AppData\\Local\\StoreGo\\browser" });

  it("режим приложения, весь экран, печать без окна, свой профиль, без автоперевода", () => {
    expect(args).toEqual(
      expect.arrayContaining([
        "--app=file:///C:/storego/scripts/ops/launch.html?port=3000",
        "--start-fullscreen",
        "--kiosk-printing",
        "--user-data-dir=C:\\Users\\Кассир\\AppData\\Local\\StoreGo\\browser",
        "--disable-features=Translate,TranslateUI",
      ]),
    );
  });

  it("аргументы с пробелами берутся в кавычки целиком", () => {
    expect(joinArgs(["--a", "--user-data-dir=C:\\Program Files\\x", "--b=1"])).toBe('--a "--user-data-dir=C:\\Program Files\\x" --b=1');
  });

  it("план ярлыков: окно кассы и запуск программы на рабочем столе и в автозапуске; без автозапуска — два", () => {
    const browser = { kind: "chrome" as const, exe: chromePf };
    const plan = shortcutPlan({ browser, env, root: "C:\\storego", startup: true });
    expect(plan.map((p) => [p.location, p.name])).toEqual([
      ["Desktop", "StoreGo Касса"],
      ["Desktop", "StoreGo Запустить программу"],
      ["Startup", "StoreGo Касса"],
      ["Startup", "StoreGo Программа"],
    ]);
    expect(plan[0].target).toBe(chromePf);
    expect(plan[0].args).toContain("--kiosk-printing");
    expect(plan[0].args).toContain("launch.html?port=3000");
    expect(plan[0].args).toContain("StoreGo\\browser");
    // Запуск программы — напрямую run-pos.cmd, свёрнуто (задание Планировщика «при входе» требует прав администратора).
    expect(plan[1]).toMatchObject({ target: "C:\\storego\\scripts\\ops\\run-pos.cmd", args: "", minimized: true });
    expect(plan[3]).toMatchObject({ target: "C:\\storego\\scripts\\ops\\run-pos.cmd", minimized: true });
    expect(shortcutScript(plan, false)).toContain("$l.WindowStyle = 7;");
    expect(shortcutPlan({ browser, env, root: "C:\\storego", startup: false })).toHaveLength(2);
    // Порт из .env попадает в адрес заставки.
    expect(shortcutPlan({ browser, env: { ...env, PORT: "3010" }, root: "C:\\storego", startup: false })[0].args).toContain("?port=3010");
  });
});

describe("скрипт PowerShell для ярлыков", () => {
  const plan = shortcutPlan({ browser: { kind: "edge", exe: edge }, env, root: "D:\\Магазин Барака's\\storego", startup: true });

  it("создание: ярлык со свойствами, одинарные кавычки в путях экранируются, имена с кириллицей", () => {
    const script = shortcutScript(plan, false);
    expect(script).toContain("CreateShortcut");
    expect(script).toContain("[Console]::OutputEncoding = [System.Text.Encoding]::UTF8");
    expect(script).toContain("$ProgressPreference = 'SilentlyContinue'");
    expect(script).toContain("'StoreGo Касса.lnk'");
    expect(script).toContain("$l.TargetPath = '" + edge + "'");
    expect(script).toContain("D:\\Магазин Барака''s\\storego");
    expect(script).toContain("GetFolderPath('Desktop')");
    expect(script).toContain("GetFolderPath('Startup')");
    expect(script).not.toContain("Remove-Item");
  });

  it("удаление: только Remove-Item для своих ярлыков, ничего не создаётся", () => {
    const script = shortcutScript(plan, true);
    expect(script).toContain("Remove-Item -LiteralPath");
    expect(script).not.toContain("CreateShortcut(");
    expect(script.match(/Remove-Item/g)).toHaveLength(plan.length);
  });

  it("команда кодируется в UTF-16LE base64 и раскодируется без потерь", () => {
    const script = shortcutScript(plan, false);
    expect(Buffer.from(encodePowerShell(script), "base64").toString("utf16le")).toBe(script);
  });
});

describe("страница-заставка launch.html", () => {
  const html = readFileSync(path.join(__dirname, "..", "scripts", "ops", "launch.html"), "utf8");

  it("ждёт /api/health, открывает кассу, проверяет порт, есть повтор и узбекский текст", () => {
    expect(html).toContain("/api/health");
    expect(html).toContain('mode: "no-cors"');
    expect(html).toContain('location.replace(base + "/app/kassa")');
    expect(html).toContain("\\d{2,5}");
    expect(html).toContain("Повторить");
    expect(html).toContain("Dastur ishga tushmoqda");
    expect(html).toContain("StoreGo Запустить программу");
  });

  it("не обращается к внешним адресам", () => {
    expect(html).not.toMatch(/https?:\/\/(?!localhost)/);
  });
});
