import path from "node:path";

// Ярлык «StoreGo Касса»: касса открывается в отдельном окне браузера (режим приложения) во весь экран, без адресной строки.
// Чистые функции без обращения к системе (проверяются тестами); сам скрипт — shortcut.ts.

export type BrowserKind = "chrome" | "edge";
export type Browser = { kind: BrowserKind; exe: string };
type Env = Record<string, string | undefined>;

// Где искать браузер: сначала Chrome, затем Edge (он есть в каждой Windows 10/11).
export function browserCandidates(env: Env): Browser[] {
  const pf = env.ProgramFiles ?? "C:\\Program Files";
  const pf86 = env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)";
  const local = env.LOCALAPPDATA;
  const list: Browser[] = [
    { kind: "chrome", exe: `${pf}\\Google\\Chrome\\Application\\chrome.exe` },
    { kind: "chrome", exe: `${pf86}\\Google\\Chrome\\Application\\chrome.exe` },
  ];
  if (local) list.push({ kind: "chrome", exe: `${local}\\Google\\Chrome\\Application\\chrome.exe` });
  list.push({ kind: "edge", exe: `${pf86}\\Microsoft\\Edge\\Application\\msedge.exe` }, { kind: "edge", exe: `${pf}\\Microsoft\\Edge\\Application\\msedge.exe` });
  return list;
}

export function findBrowser(env: Env, exists: (file: string) => boolean): Browser | null {
  return browserCandidates(env).find((b) => exists(b.exe)) ?? null;
}

// C:\storego\scripts\ops\launch.html -> file:///C:/storego/scripts/ops/launch.html (пробелы и кириллица кодируются).
export function fileUrl(winPath: string): string {
  const normalized = winPath.replace(/\\/g, "/");
  const encoded = normalized.split("/").map((part, i) => (i === 0 && /^[A-Za-z]:$/.test(part) ? part : encodeURIComponent(part))).join("/");
  return `file:///${encoded}`;
}

export function appPort(env: Env): string {
  const port = env.PORT ?? "3000";
  return /^\d{2,5}$/.test(port) ? port : "3000";
}

// Страница-заставка ждёт запуска программы и сама открывает кассу (порт передаётся параметром).
export function launcherUrl(launchHtml: string, port: string): string {
  return `${fileUrl(launchHtml)}?port=${port}`;
}

// Аргументы браузера. Отдельный профиль (user-data-dir) нужен, чтобы окно кассы было своим процессом: иначе, если обычный
// Chrome уже открыт, флаги (печать без окна, во весь экран) игнорируются и окно открывается в чужом профиле.
// Перевод страниц отключён: автоперевод искажал бы названия и суммы.
export function browserArgs(opts: { url: string; profileDir: string }): string[] {
  return [
    `--app=${opts.url}`,
    "--start-fullscreen",
    "--kiosk-printing",
    `--user-data-dir=${opts.profileDir}`,
    "--disable-features=Translate,TranslateUI",
    "--no-first-run",
    "--no-default-browser-check",
  ];
}

// Строка аргументов для ярлыка: аргумент с пробелами берётся в кавычки целиком.
export function joinArgs(args: string[]): string {
  return args.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(" ");
}

export type ShortcutItem = {
  location: "Desktop" | "Startup";
  name: string;
  target: string;
  args: string;
  workDir: string;
  description: string;
  // Свёрнутое окно (для запуска программы: окно консоли не мешает кассе).
  minimized?: boolean;
};

const SHORTCUT_NAMES = { kassa: "StoreGo Касса", start: "StoreGo Запустить программу", program: "StoreGo Программа" } as const;

// Какие ярлыки создаются: окно кассы (на рабочем столе и в автозапуске), «Запустить программу» на рабочем столе и
// «Программа» в автозапуске. Оба запускают run-pos.cmd напрямую (свёрнуто): задание Планировщика «при входе в Windows»
// создаёт только администратор, а ярлык в папке «Автозагрузка» работает у любого пользователя. Повторный запуск безопасен:
// start.ts выходит, если программа уже отвечает.
export function shortcutPlan(opts: { browser: Browser; env: Env; root: string; startup: boolean }): ShortcutItem[] {
  const profileDir = `${opts.env.LOCALAPPDATA ?? path.join(opts.env.USERPROFILE ?? "C:\\Users\\Public", "AppData", "Local")}\\StoreGo\\browser`;
  const url = launcherUrl(path.join(opts.root, "scripts", "ops", "launch.html"), appPort(opts.env));
  const args = joinArgs(browserArgs({ url, profileDir }));
  const kassa = (location: ShortcutItem["location"]): ShortcutItem => ({
    location,
    name: SHORTCUT_NAMES.kassa,
    target: opts.browser.exe,
    args,
    workDir: opts.root,
    description: "StoreGo: касса",
  });
  const runPos = path.join(opts.root, "scripts", "ops", "run-pos.cmd");
  const program = (location: ShortcutItem["location"], name: string): ShortcutItem => ({
    location,
    name,
    target: runPos,
    args: "",
    workDir: opts.root,
    description: "StoreGo: запустить программу",
    minimized: true,
  });
  const items: ShortcutItem[] = [kassa("Desktop"), program("Desktop", SHORTCUT_NAMES.start)];
  if (opts.startup) items.push(kassa("Startup"), program("Startup", SHORTCUT_NAMES.program));
  return items;
}

const ps = (value: string) => `'${value.replace(/'/g, "''")}'`;

// Скрипт PowerShell: создать (или удалить) ярлыки. Папки рабочего стола и автозапуска берутся у Windows.
export function shortcutScript(items: ShortcutItem[], remove: boolean): string {
  // UTF-8 на выходе (иначе русский текст приходит в кодировке консоли) и без служебного текста прогресса.
  const lines = ["$ErrorActionPreference = 'Stop'", "$ProgressPreference = 'SilentlyContinue'", "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8", "$shell = New-Object -ComObject WScript.Shell", "$dirs = @{ Desktop = [Environment]::GetFolderPath('Desktop'); Startup = [Environment]::GetFolderPath('Startup') }"];
  for (const it of items) {
    const file = `(Join-Path $dirs[${ps(it.location)}] ${ps(`${it.name}.lnk`)})`;
    if (remove) {
      lines.push(`$f = ${file}; if (Test-Path $f) { Remove-Item -LiteralPath $f -Force; Write-Output ('удалён: ' + $f) } else { Write-Output ('нет: ' + $f) }`);
    } else {
      lines.push(
        `$l = $shell.CreateShortcut(${file}); $l.TargetPath = ${ps(it.target)}; $l.Arguments = ${ps(it.args)}; $l.WorkingDirectory = ${ps(it.workDir)}; $l.Description = ${ps(it.description)};${it.minimized ? " $l.WindowStyle = 7;" : ""} $l.IconLocation = ${ps(`${it.target},0`)}; $l.Save(); Write-Output ('создан: ' + $l.FullName)`,
      );
    }
  }
  return lines.join("\n");
}

// PowerShell принимает команду как UTF-16LE в base64: без проблем с кавычками и кириллицей.
export function encodePowerShell(script: string): string {
  return Buffer.from(script, "utf16le").toString("base64");
}
