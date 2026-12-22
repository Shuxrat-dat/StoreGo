import { execFile } from "node:child_process";
import net from "node:net";
import type { Codepage } from "./escpos";

// Принтер чеков: настройки из .env и отправка готовых байт ESC/POS.
//   PRINTER_MODE=off        (по умолчанию) касса печатает через браузер, как раньше
//   PRINTER_MODE=windows    PRINTER_NAME=<имя принтера в Windows>: байты уходят в очередь печати без драйверной обработки (RAW); подходит USB
//   PRINTER_MODE=network    PRINTER_HOST=<адрес>, PRINTER_PORT=9100: байты уходят на принтер по сети
//   PRINTER_CODEPAGE=866|1251  кодировка кириллицы (по умолчанию 866); PRINTER_DRAWER=on — открывать ящик после наличной продажи
// Неверные настройки не ломают кассу: режим становится off, причина — в поле problem.

export type PrinterMode = "off" | "windows" | "network";
export type PrinterConfig = { mode: PrinterMode; name?: string; host?: string; port: number; codepage: Codepage; drawer: boolean; problem?: string };

const HOST_RE = /^[A-Za-z0-9][A-Za-z0-9.-]{0,252}$/;

export function printerConfig(env: Record<string, string | undefined> = process.env): PrinterConfig {
  const off = (problem?: string): PrinterConfig => ({ mode: "off", port: 9100, codepage: 866, drawer: false, ...(problem ? { problem } : {}) });
  const mode = (env.PRINTER_MODE ?? "off").trim().toLowerCase();
  if (mode === "off" || mode === "") return off();
  if (mode !== "windows" && mode !== "network") return off("PRINTER_MODE must be off, windows or network");

  const codepageRaw = (env.PRINTER_CODEPAGE ?? "866").trim();
  if (codepageRaw !== "866" && codepageRaw !== "1251") return off("PRINTER_CODEPAGE must be 866 or 1251");
  const drawer = ["on", "true", "1", "yes"].includes((env.PRINTER_DRAWER ?? "").trim().toLowerCase());
  const base = { codepage: Number(codepageRaw) as Codepage, drawer };

  if (mode === "windows") {
    const name = (env.PRINTER_NAME ?? "").trim();
    if (!name || name.length > 200 || /[\u0000-\u001f]/.test(name)) return off("PRINTER_NAME is required (printer name as shown in Windows)");
    return { mode, name, port: 9100, ...base };
  }
  const host = (env.PRINTER_HOST ?? "").trim();
  if (!HOST_RE.test(host)) return off("PRINTER_HOST is required (printer address, for example 192.168.1.50)");
  const port = Number((env.PRINTER_PORT ?? "9100").trim());
  if (!Number.isInteger(port) || port < 1 || port > 65535) return off("PRINTER_PORT must be a port number");
  return { mode, host, port, ...base };
}

export class PrinterError extends Error {
  constructor(
    readonly kind: "CONNECT" | "TIMEOUT" | "SPOOLER",
    message: string,
  ) {
    super(message);
  }
}

// Отправка по сети: соединение, запись, закрытие нашей стороны. Успех — данные сброшены в сеть (принтеры на порту 9100 часто
// не закрывают соединение сами, поэтому ответа от них не ждём). Ошибка соединения или тишина дольше таймаута — PrinterError.
export function sendViaNetwork(host: string, port: number, bytes: Uint8Array, timeoutMs = 5000, connect: typeof net.createConnection = net.createConnection): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const socket = connect({ host, port });
    const fail = (err: PrinterError) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      reject(err);
    };
    socket.setTimeout(timeoutMs, () => fail(new PrinterError("TIMEOUT", "Printer did not respond in time")));
    socket.on("error", (e) => fail(new PrinterError("CONNECT", `Cannot reach the printer: ${(e as NodeJS.ErrnoException).code ?? "error"}`)));
    socket.on("connect", () =>
      socket.end(Buffer.from(bytes), () => {
        if (settled) return;
        settled = true;
        // Соединение закроется само; если принтер его держит, закрываем через секунду.
        socket.setTimeout(1000, () => socket.destroy());
        resolve();
      }),
    );
  });
}

// Неизменяемый скрипт PowerShell: байты приходят в stdin (base64), имя принтера — в переменной окружения. В текст скрипта
// ничего не подставляется, поэтому имя принтера не может повлиять на выполняемую команду.
export const WINDOWS_RAW_SCRIPT = String.raw`$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class StoreGoRawPrint {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public class DocInfo {
    [MarshalAs(UnmanagedType.LPWStr)] public string DocName;
    [MarshalAs(UnmanagedType.LPWStr)] public string OutputFile;
    [MarshalAs(UnmanagedType.LPWStr)] public string DataType;
  }
  [DllImport("winspool.drv", EntryPoint = "OpenPrinterW", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool OpenPrinter(string name, out IntPtr handle, IntPtr defaults);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool ClosePrinter(IntPtr handle);
  [DllImport("winspool.drv", EntryPoint = "StartDocPrinterW", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool StartDocPrinter(IntPtr handle, int level, [In, MarshalAs(UnmanagedType.LPStruct)] DocInfo info);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool EndDocPrinter(IntPtr handle);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool StartPagePrinter(IntPtr handle);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool EndPagePrinter(IntPtr handle);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool WritePrinter(IntPtr handle, byte[] data, int count, out int written);
  public static void Send(string printer, byte[] data) {
    IntPtr h;
    if (!OpenPrinter(printer, out h, IntPtr.Zero)) throw new Exception("OpenPrinter failed, error " + Marshal.GetLastWin32Error());
    try {
      var info = new DocInfo { DocName = "StoreGo", OutputFile = null, DataType = "RAW" };
      if (!StartDocPrinter(h, 1, info)) throw new Exception("StartDocPrinter failed, error " + Marshal.GetLastWin32Error());
      try {
        if (!StartPagePrinter(h)) throw new Exception("StartPagePrinter failed, error " + Marshal.GetLastWin32Error());
        int written;
        if (!WritePrinter(h, data, data.Length, out written) || written != data.Length) throw new Exception("WritePrinter failed, error " + Marshal.GetLastWin32Error());
        EndPagePrinter(h);
      } finally { EndDocPrinter(h); }
    } finally { ClosePrinter(h); }
  }
}
'@
$name = $env:STOREGO_PRINTER
$b64 = [Console]::In.ReadToEnd().Trim()
[StoreGoRawPrint]::Send($name, [Convert]::FromBase64String($b64))
Write-Output 'ok'
`;

type Exec = (file: string, args: string[], options: { env: NodeJS.ProcessEnv; timeout: number }, cb: (error: Error | null, stdout: string, stderr: string) => void) => { stdin: { end(data: string): void } | null };

// Отправка через очередь печати Windows (RAW): подходит принтеру по USB с установленным драйвером.
export function sendViaWindows(name: string, bytes: Uint8Array, exec: Exec = execFile as unknown as Exec, timeoutMs = 20000): Promise<void> {
  return new Promise((resolve, reject) => {
    const encoded = Buffer.from(WINDOWS_RAW_SCRIPT, "utf16le").toString("base64");
    const child = exec(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded],
      { env: { ...process.env, STOREGO_PRINTER: name }, timeout: timeoutMs },
      (error, stdout, stderr) => {
        if (!error && stdout.includes("ok")) return resolve();
        const raw = (stderr || stdout || error?.message || "unknown error").replace(/\s+/g, " ").trim();
        // PowerShell отдаёт ошибку в служебном формате; нужна только строка вида «OpenPrinter failed, error 1801».
        const known = /\w+ failed, error \d+/.exec(raw)?.[0];
        reject(new PrinterError("SPOOLER", `Windows print queue error: ${known ?? raw.slice(0, 120)}`));
      },
    );
    child.stdin?.end(Buffer.from(bytes).toString("base64"));
  });
}

// Задания идут строго по очереди: два чека подряд не перемешиваются в принтере.
let tail: Promise<unknown> = Promise.resolve();
export function inOrder<T>(job: () => Promise<T>): Promise<T> {
  const run = tail.then(job, job);
  tail = run.catch(() => undefined);
  return run;
}

export async function sendRaw(config: PrinterConfig, bytes: Uint8Array): Promise<void> {
  if (config.mode === "windows") return inOrder(() => sendViaWindows(config.name!, bytes));
  if (config.mode === "network") return inOrder(() => sendViaNetwork(config.host!, config.port, bytes));
  throw new PrinterError("CONNECT", "Direct printing is off");
}

// Список принтеров, установленных в Windows на компьютере, где работает программа (мастер «Оборудование», E1).
// Имена приходят в UTF-8, лишнее отбрасывается: не больше 50 имён по 200 символов без управляющих знаков.
export const WINDOWS_LIST_SCRIPT = "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Get-Printer | ForEach-Object { $_.Name }";

export function parsePrinterNames(stdout: string): string[] {
  const names = stdout
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && l.length <= 200 && !/[\u0000-\u001f]/.test(l));
  return [...new Set(names)].slice(0, 50);
}

export function listWindowsPrinters(exec: Exec = execFile as unknown as Exec, timeoutMs = 10000): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const encoded = Buffer.from(WINDOWS_LIST_SCRIPT, "utf16le").toString("base64");
    exec(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded],
      { env: process.env, timeout: timeoutMs },
      (error, stdout) => {
        if (error) return reject(new PrinterError("SPOOLER", "Cannot read the list of Windows printers"));
        resolve(parsePrinterNames(stdout));
      },
    );
  });
}
