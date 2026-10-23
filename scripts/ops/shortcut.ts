import "dotenv/config";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import {
  appPort,
  encodePowerShell,
  findBrowser,
  shortcutPlan,
  shortcutScript,
} from "./shortcut-lib";

// Ярлыки кассы на моноблоке.
//   npm run ops:shortcut -- --dry-run     показать, что будет создано
//   npm run ops:shortcut                  создать «StoreGo Касса» (рабочий стол и автозапуск) и «StoreGo Запустить программу»
//   npm run ops:shortcut -- --no-startup  то же, но без автозапуска окна кассы при входе в Windows
//   npm run ops:shortcut -- --remove      удалить эти ярлыки
// Касса открывается в отдельном окне браузера (Chrome, если его нет — Edge) во весь экран, печать чека без окна выбора принтера.
const dry = process.argv.includes("--dry-run");
const remove = process.argv.includes("--remove");
const startup = !process.argv.includes("--no-startup");

function main() {
  if (process.platform !== "win32") {
    console.log("Ярлыки создаются только в Windows. На Linux откройте http://localhost:3000/app/kassa в браузере в режиме приложения (chromium --app=…).");
    return;
  }
  const env = process.env;
  const browser = findBrowser(env, existsSync);
  if (!browser && !remove) {
    throw new Error("Не найден Chrome или Edge. Установите Google Chrome (google.com/chrome) и повторите команду.");
  }
  const items = shortcutPlan({
    browser: browser ?? { kind: "edge", exe: "" },
    env,
    root: process.cwd(),
    startup,
  });
  if (browser) console.log(`Браузер: ${browser.kind === "chrome" ? "Google Chrome" : "Microsoft Edge"} (${browser.exe}); порт программы ${appPort(env)}.`);
  for (const it of items) console.log(`${remove ? "удалить" : "создать"}: ${it.location === "Desktop" ? "рабочий стол" : "автозапуск"} → ${it.name}`);
  if (dry) {
    console.log("(пробный запуск: ничего не создано)");
    return;
  }
  const r = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encodePowerShell(shortcutScript(items, remove))], {
    encoding: "utf8",
  });
  if (r.status !== 0) throw new Error(`PowerShell не смог выполнить: ${(r.stderr || r.stdout).trim().split("\n").slice(-2).join(" | ")}`);
  for (const line of r.stdout.split("\n").map((l) => l.trim()).filter(Boolean)) console.log(line);
  if (!remove) console.log("Готово. Запустите «StoreGo Касса» с рабочего стола. Выход из полноэкранного режима — F11.");
}

try {
  main();
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
}
