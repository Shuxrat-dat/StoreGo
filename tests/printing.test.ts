import { EventEmitter } from "node:events";
import net from "node:net";
import {
  inOrder,
  printerConfig,
  PrinterError,
  sendViaNetwork,
  sendViaWindows,
  WINDOWS_RAW_SCRIPT,
} from "@/modules/printing/device";
import {
  buildReceiptBytes,
  buildTestBytes,
  dateTimeText,
  drawerBytes,
  encodeText,
  moneyText,
  qtyText,
  twoColumns,
  WIDTH_CHARS,
  wrap,
  type BuildOptions,
  type PrintableReceipt,
} from "@/modules/printing/escpos";
import { classifyPrint } from "@/components/kassa/print-api";
import { messages, translate, unitLabel } from "@/lib/i18n/messages";
import { printerMessages } from "@/lib/i18n/printer-messages";
import type { Locale } from "@/lib/i18n/config";

const bytesOf = (text: string, cp: 866 | 1251) => encodeText(text, cp);

// Обратное преобразование для проверки: байты чека -> строки текста (команды ESC/POS пропускаются).
function decode(bytes: Uint8Array, cp: 866 | 1251): { lines: string[]; commands: string[] } {
  const rev = new Map<number, string>();
  for (const ch of "АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯабвгдеёжзийклмнопрстуфхцчшщъыьэюя№") rev.set(encodeText(ch, cp)[0], ch);
  const lines: string[] = [];
  const commands: string[] = [];
  let cur = "";
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b === 0x1b) {
      const c = bytes[i + 1];
      const len = c === 0x40 ? 2 : c === 0x70 ? 5 : 3;
      commands.push(`ESC ${c.toString(16)} ${[...bytes.slice(i + 2, i + len)].join(",")}`.trim());
      i += len - 1;
    } else if (b === 0x1d) {
      // GS ! n (размер символов) — 3 байта, GS V m n (обрезка) — 4 байта.
      const len = bytes[i + 1] === 0x21 ? 3 : 4;
      commands.push(`GS ${bytes[i + 1].toString(16)} ${[...bytes.slice(i + 2, i + len)].join(",")}`);
      i += len - 1;
    } else if (b === 0x0a) {
      lines.push(cur);
      cur = "";
    } else cur += b < 0x80 && b >= 0x20 ? String.fromCharCode(b) : (rev.get(b) ?? `<${b.toString(16)}>`);
  }
  if (cur) lines.push(cur);
  return { lines, commands };
}

const receipt: PrintableReceipt = {
  number: 7,
  createdAt: "2026-10-23T08:15:00.000Z",
  total: "42500.00",
  items: [
    { name: "Молоко «Простоквашино» пастеризованное 3,2% 1 литр очень длинное название", unitCode: "pcs", qty: "2.000", unitPrice: "12500.00", lineTotal: "25000.00" },
    { name: "Яблоки", unitCode: "kg", qty: "1.250", unitPrice: "14000.00", lineTotal: "17500.00" },
  ],
  payments: [{ method: "CASH", amount: "42500.00" }],
};

const options = (locale: Locale, over: Partial<BuildOptions> = {}): BuildOptions => ({
  width: "80",
  codepage: 866,
  storeName: "Магазин Барака",
  unitLabel: (c) => unitLabel(locale, c),
  labels: {
    copy: translate(locale, "pos.receipt.copy"),
    title: translate(locale, "pos.receipt.title", { number: 7 }),
    total: translate(locale, "pos.total"),
    cash: translate(locale, "pos.pay.cash"),
    card: translate(locale, "pos.pay.card"),
    coins: translate(locale, "pos.pay.coins"),
    debt: translate(locale, "pos.pay.debt"),
    received: translate(locale, "pos.received"),
    change: translate(locale, "pos.change"),
    thanks: translate(locale, "pos.receipt.thanks"),
    contact: translate(locale, "pos.receipt.contact"),
    currency: translate(locale, "pos.currency"),
  },
  ...over,
});

describe("кодировка текста для принтера", () => {
  it("CP866: кириллица, ё и №", () => {
    expect(bytesOf("Аб Яя Ёё №", 866)).toEqual([0x80, 0xa1, 0x20, 0x9f, 0xef, 0x20, 0xf0, 0xf1, 0x20, 0xfc]);
  });

  it("CP1251: кириллица, ё и №", () => {
    expect(bytesOf("Аб Яя Ёё №", 1251)).toEqual([0xc0, 0xe1, 0x20, 0xdf, 0xff, 0x20, 0xa8, 0xb8, 0x20, 0xb9]);
  });

  it("узбекская латиница и типографика заменяются простыми знаками, неизвестное — «?», управляющие отбрасываются", () => {
    const text = (s: string) => String.fromCharCode(...bytesOf(s, 866));
    expect(text("oʻ gʻ")).toBe("o' g'");
    expect(text("a b")).toBe("a b");
    expect(text("€")).toBe("?");
    expect(text("a\u0007b\nc")).toBe("abc");
    expect(text("5×2 — ok")).toBe("5x2 - ok");
    expect(text("«x»")).toBe('"x"');
  });
});

describe("разметка текста", () => {
  it("перенос по словам и разрезание слишком длинных слов", () => {
    expect(wrap("hello world foo", 10)).toEqual(["hello", "world foo"]);
    expect(wrap("abcdefghijklmno", 10)).toEqual(["abcdefghij", "klmno"]);
    expect(wrap("", 10)).toEqual([""]);
  });

  it("две колонки: помещается в строку или значение уходит вниз вправо", () => {
    expect(twoColumns("A", "1", 6)).toEqual(["A    1"]);
    expect(twoColumns("очень длинное название", "100", 10)).toEqual(["очень", "длинное", "название", "       100"]);
  });

  it("числа и время как на экране: разряды пробелом, количество без лишних нулей, время по Ташкенту", () => {
    expect(moneyText("12500.00")).toBe("12 500");
    expect(moneyText("1250000.50")).toBe("1 250 000,50");
    expect(moneyText("0.00")).toBe("0");
    expect(qtyText("2.000")).toBe("2");
    expect(qtyText("1.250")).toBe("1,25");
    expect(qtyText("5")).toBe("5");
    expect(dateTimeText("2026-10-23T08:15:00.000Z")).toBe("23.10.2026 13:15");
  });
});

describe("чек ESC/POS", () => {
  it("начинается с сброса и выбора кодовой страницы, заканчивается обрезкой; ящик — только если запрошен", () => {
    const plain = decode(buildReceiptBytes(receipt, options("ru")), 866);
    expect(plain.commands[0]).toBe("ESC 40");
    expect(plain.commands[1]).toBe("ESC 74 17");
    expect(plain.commands[plain.commands.length - 1]).toBe("GS 56 66,0");
    expect(plain.commands.some((c) => c.startsWith("ESC 70"))).toBe(false);

    const withDrawer = buildReceiptBytes(receipt, options("ru", { openDrawer: true }));
    expect([...withDrawer.slice(-5)]).toEqual([...drawerBytes()]);
    expect([...buildReceiptBytes(receipt, options("ru", { codepage: 1251 })).slice(0, 5)]).toEqual([0x1b, 0x40, 0x1b, 0x74, 46]);
  });

  it("ни одна строка не длиннее ширины ленты: 58 мм — 32, 80 мм — 48; длинное название переносится", () => {
    for (const width of ["58", "80"] as const) {
      const { lines } = decode(buildReceiptBytes(receipt, options("ru", { width })), 866);
      for (const l of lines) expect(l.length).toBeLessThanOrEqual(WIDTH_CHARS[width]);
      expect(lines.filter((l) => l.includes("Простоквашино") || l.includes("название")).length).toBeGreaterThanOrEqual(1);
    }
  });

  it("содержимое (вид как у магазина, 29.11.2026): название, номер и дата, товары через пунктир, суммы, оплата, принято и сдача, телефон", () => {
    const text = decode(buildReceiptBytes(receipt, options("ru", { change: "7500", contactPhone: "+998 90 101 56 44" })), 866).lines.join("\n");
    expect(text).not.toContain("StoreGo");
    expect(text).not.toContain("ФИСКАЛЬН");
    expect(text).toContain("- - - -");
    for (const part of ["Магазин Барака", "Чек №7 - 23.10.2026 13:15", "Для связи:", "+998 90 101 56 44", "2 шт x 12 500", "25 000", "1,25 кг x 14 000", "17 500", "ИТОГО:", "42 500 сум", "Наличные:", "Принято:", "50 000 сум", "Сдача:", "7 500 сум", "Спасибо за покупку!"]) {
      expect(text).toContain(part);
    }
    expect(text).not.toContain("КОПИЯ");
  });

  it("копия чека: метка «КОПИЯ ЧЕКА», без «Принято» и «Сдача» даже если сдача передана", () => {
    const text = decode(buildReceiptBytes(receipt, options("ru", { copy: true, change: "7500" })), 866).lines.join("\n");
    expect(text).toContain("*** КОПИЯ ЧЕКА ***");
    expect(text).not.toContain("Для связи:");
    expect(text).not.toContain("Принято");
    expect(text).not.toContain("Сдача");
  });

  it("оплата картой: нет строк «Принято» и «Сдача»; смешанная — обе оплаты", () => {
    const card = { ...receipt, payments: [{ method: "CARD" as const, amount: "42500.00" }] };
    const t1 = decode(buildReceiptBytes(card, options("ru", { change: "100" })), 866).lines.join("\n");
    expect(t1).toContain("Карта:");
    expect(t1).not.toContain("Принято");
    const mixed = { ...receipt, payments: [{ method: "CASH" as const, amount: "20000.00" }, { method: "CARD" as const, amount: "22500.00" }] };
    const t2 = decode(buildReceiptBytes(mixed, options("ru")), 866).lines.join("\n");
    expect(t2).toContain("Наличные:");
    expect(t2).toContain("Карта:");
    expect(t2).toContain("Принято:");
  });

  it("сдача проверяется как целое число; мусор игнорируется", () => {
    const t = decode(buildReceiptBytes(receipt, options("ru", { change: "abc" })), 866).lines.join("\n");
    expect(t).not.toContain("Сдача");
    expect(t).toContain("Принято:");
  });

  it("узбекский чек печатается безопасными знаками", () => {
    const text = decode(buildReceiptBytes(receipt, options("uz-Latn")), 866).lines.join("\n");
    expect(text).toContain("Xaridingiz uchun rahmat!");
    expect(text).toContain("so'm");
    expect(text).not.toContain("ʻ");
    expect(text).not.toMatch(/<[0-9a-f]{2}>/);
  });

  it("тестовая печать: заголовок, все буквы, линейка цифр по ширине, обрезка", () => {
    const { lines, commands } = decode(buildTestBytes({ width: "58", codepage: 866, title: "StoreGo: TEST", sample: "АБВ абв № Oʻzbek" }), 866);
    expect(lines.join("\n")).toContain("StoreGo: TEST");
    expect(lines.join("\n")).toContain("АБВ абв № O'zbek");
    expect(lines.some((l) => l === "01234567890123456789012345678901")).toBe(true);
    expect(commands[commands.length - 1]).toBe("GS 56 66,0");
  });

  it("команда открытия ящика", () => {
    expect([...drawerBytes()]).toEqual([0x1b, 0x70, 0x00, 0x19, 0xfa]);
  });
});

describe("настройки принтера из окружения", () => {
  it("по умолчанию выключено", () => {
    expect(printerConfig({})).toMatchObject({ mode: "off", drawer: false });
    expect(printerConfig({ PRINTER_MODE: "off" }).problem).toBeUndefined();
    expect(printerConfig({ PRINTER_MODE: "" }).mode).toBe("off");
  });

  it("windows: имя обязательно; кодировка и ящик", () => {
    expect(printerConfig({ PRINTER_MODE: "windows", PRINTER_NAME: "Xprinter XP-80T", PRINTER_DRAWER: "on" })).toEqual({ mode: "windows", name: "Xprinter XP-80T", port: 9100, codepage: 866, drawer: true });
    expect(printerConfig({ PRINTER_MODE: "Windows", PRINTER_NAME: " XP ", PRINTER_CODEPAGE: "1251" })).toMatchObject({ mode: "windows", name: "XP", codepage: 1251, drawer: false });
    expect(printerConfig({ PRINTER_MODE: "windows" })).toMatchObject({ mode: "off", problem: expect.stringContaining("PRINTER_NAME") });
    expect(printerConfig({ PRINTER_MODE: "windows", PRINTER_NAME: "bad\nname" }).mode).toBe("off");
    expect(printerConfig({ PRINTER_MODE: "windows", PRINTER_NAME: "x".repeat(201) }).mode).toBe("off");
  });

  it("network: адрес обязателен, порт по умолчанию 9100, проверка значений", () => {
    expect(printerConfig({ PRINTER_MODE: "network", PRINTER_HOST: "192.168.1.50" })).toMatchObject({ mode: "network", host: "192.168.1.50", port: 9100 });
    expect(printerConfig({ PRINTER_MODE: "network", PRINTER_HOST: "printer.local", PRINTER_PORT: "9101" })).toMatchObject({ host: "printer.local", port: 9101 });
    for (const bad of [{ PRINTER_HOST: "" }, { PRINTER_HOST: "a b" }, { PRINTER_HOST: "x;rm -rf" }, { PRINTER_HOST: "1.2.3.4", PRINTER_PORT: "0" }, { PRINTER_HOST: "1.2.3.4", PRINTER_PORT: "70000" }, { PRINTER_HOST: "1.2.3.4", PRINTER_PORT: "abc" }]) {
      expect(printerConfig({ PRINTER_MODE: "network", ...bad }).mode).toBe("off");
    }
  });

  it("неизвестный режим и неверная кодировка не ломают кассу: режим off с пояснением", () => {
    expect(printerConfig({ PRINTER_MODE: "usb" })).toMatchObject({ mode: "off", problem: expect.stringContaining("PRINTER_MODE") });
    expect(printerConfig({ PRINTER_MODE: "windows", PRINTER_NAME: "X", PRINTER_CODEPAGE: "437" })).toMatchObject({ mode: "off", problem: expect.stringContaining("PRINTER_CODEPAGE") });
  });
});

describe("отправка по сети (локальный сервер вместо принтера)", () => {
  function server(onClose: "close" | "hold") {
    const received: Buffer[] = [];
    const sockets: net.Socket[] = [];
    const srv = net.createServer((s) => {
      sockets.push(s);
      s.on("data", (d) => received.push(d));
      s.on("end", () => onClose === "close" && s.end());
    });
    return new Promise<{ port: number; received: Buffer[]; close: () => Promise<void> }>((resolve) =>
      srv.listen(0, "127.0.0.1", () =>
        resolve({
          port: (srv.address() as net.AddressInfo).port,
          received,
          close: () =>
            new Promise((r) => {
              sockets.forEach((s) => s.destroy());
              srv.close(() => r());
            }),
        }),
      ),
    );
  }

  it("байты доходят до принтера целиком", async () => {
    const s = await server("close");
    const data = Uint8Array.from({ length: 3000 }, (_, i) => i % 256);
    await sendViaNetwork("127.0.0.1", s.port, data);
    await new Promise((r) => setTimeout(r, 100));
    expect(Buffer.concat(s.received).equals(Buffer.from(data))).toBe(true);
    await s.close();
  });

  it("принтер, который не закрывает соединение, не превращает успех в ошибку (быстрее таймаута)", async () => {
    const s = await server("hold");
    const started = Date.now();
    await sendViaNetwork("127.0.0.1", s.port, Uint8Array.from([1, 2, 3]), 5000);
    expect(Date.now() - started).toBeLessThan(2000);
    await new Promise((r) => setTimeout(r, 100));
    expect(Buffer.concat(s.received)).toEqual(Buffer.from([1, 2, 3]));
    await s.close();
  });

  it("принтер недоступен: ошибка CONNECT без подробностей сети", async () => {
    const s = await server("close");
    const port = s.port;
    await s.close();
    const err = await sendViaNetwork("127.0.0.1", port, Uint8Array.from([1])).catch((e) => e);
    expect(err).toBeInstanceOf(PrinterError);
    expect(err.kind).toBe("CONNECT");
    expect(err.message).toContain("ECONNREFUSED");
  });

  it("молчащий принтер: ошибка TIMEOUT", async () => {
    class Fake extends EventEmitter {
      setTimeout(ms: number, cb: () => void) {
        setTimeout(cb, ms);
      }
      end() {}
      destroy() {}
    }
    const connect = (() => new Fake()) as unknown as typeof net.createConnection;
    const err = await sendViaNetwork("10.0.0.1", 9100, Uint8Array.from([1]), 30, connect).catch((e) => e);
    expect(err).toBeInstanceOf(PrinterError);
    expect(err.kind).toBe("TIMEOUT");
  });
});

describe("отправка через очередь печати Windows", () => {
  type Cb = (error: Error | null, stdout: string, stderr: string) => void;
  const fakeExec = (reply: (cb: Cb) => void) => {
    const seen: { file: string; args: string[]; env: NodeJS.ProcessEnv; stdin: string[] } = { file: "", args: [], env: {} as NodeJS.ProcessEnv, stdin: [] };
    const exec = (file: string, args: string[], options: { env: NodeJS.ProcessEnv }, cb: Cb) => {
      Object.assign(seen, { file, args, env: options.env });
      setImmediate(() => reply(cb));
      return { stdin: { end: (d: string) => seen.stdin.push(d) } };
    };
    return { exec, seen };
  };

  it("успех: байты уходят в stdin как base64, имя принтера — в переменной окружения, команда — закодированный неизменяемый скрипт", async () => {
    const { exec, seen } = fakeExec((cb) => cb(null, "ok\r\n", ""));
    await sendViaWindows("Xprinter XP-80T", Uint8Array.from([0x1b, 0x40, 0x41]), exec);
    expect(seen.file).toBe("powershell.exe");
    expect(seen.args).toEqual(expect.arrayContaining(["-NoProfile", "-NonInteractive", "-EncodedCommand"]));
    expect(seen.env.STOREGO_PRINTER).toBe("Xprinter XP-80T");
    expect(Buffer.from(seen.stdin[0], "base64")).toEqual(Buffer.from([0x1b, 0x40, 0x41]));
    const script = Buffer.from(seen.args[seen.args.length - 1], "base64").toString("utf16le");
    expect(script).toBe(WINDOWS_RAW_SCRIPT);
    expect(seen.args.join(" ")).not.toContain("Xprinter");
  });

  it("скрипт без подстановок: данные принтера и чека в нём не встречаются", () => {
    expect(WINDOWS_RAW_SCRIPT).toContain('DataType = "RAW"');
    expect(WINDOWS_RAW_SCRIPT).toContain("$env:STOREGO_PRINTER");
    expect(WINDOWS_RAW_SCRIPT).not.toContain("${");
  });

  it("ошибка очереди: из служебного вывода PowerShell берётся понятная часть", async () => {
    const { exec } = fakeExec((cb) => cb(new Error("exit 1"), "", '#< CLIXML <Objs><S S="Error">... "OpenPrinter failed, error 1801"_x000D__x000A_</S>'));
    const err = await sendViaWindows("Нет такого", Uint8Array.from([1]), exec).catch((e) => e);
    expect(err).toBeInstanceOf(PrinterError);
    expect(err.kind).toBe("SPOOLER");
    expect(err.message).toBe("Windows print queue error: OpenPrinter failed, error 1801");
  });

  it("без «ok» в ответе — ошибка; длинный неизвестный текст обрезается", async () => {
    const { exec } = fakeExec((cb) => cb(null, "странный ответ".repeat(50), ""));
    const err = await sendViaWindows("X", Uint8Array.from([1]), exec).catch((e) => e);
    expect(err.kind).toBe("SPOOLER");
    expect(err.message.length).toBeLessThan(200);
  });

  (process.platform === "win32" ? it : it.skip)("настоящий PowerShell: скрипт компилируется, несуществующий принтер даёт ошибку 1801 и ничего не печатает", async () => {
    const err = await sendViaWindows("StoreGo-NO-SUCH-PRINTER-XYZ", Uint8Array.from([0x1b, 0x40])).catch((e) => e);
    expect(err).toBeInstanceOf(PrinterError);
    expect(err.message).toBe("Windows print queue error: OpenPrinter failed, error 1801");
  }, 30_000);
});

describe("очередь заданий", () => {
  it("задания выполняются по одному, в порядке отправки, ошибка не блокирует следующие", async () => {
    const log: string[] = [];
    const job = (name: string, ms: number, fail = false) => () =>
      new Promise<void>((resolve, reject) => {
        log.push(`start ${name}`);
        setTimeout(() => {
          log.push(`end ${name}`);
          if (fail) reject(new Error(name));
          else resolve();
        }, ms);
      });
    const results = await Promise.allSettled([inOrder(job("a", 30)), inOrder(job("b", 5, true)), inOrder(job("c", 5))]);
    expect(log).toEqual(["start a", "end a", "start b", "end b", "start c", "end c"]);
    expect(results.map((r) => r.status)).toEqual(["fulfilled", "rejected", "fulfilled"]);
  });
});

describe("клиент кассы: разбор ответа прямой печати", () => {
  it("успех, выключено, сбой принтера, истёкшая сессия и прочее", () => {
    expect(classifyPrint(200, { ok: true, drawerOpened: true })).toEqual({ ok: true, drawerOpened: true });
    expect(classifyPrint(200, { ok: true })).toEqual({ ok: true, drawerOpened: false });
    expect(classifyPrint(409, { error: { code: "CONFLICT", details: { reason: "PRINTER_OFF" } } })).toEqual({ ok: false, reason: "PRINTER_OFF" });
    expect(classifyPrint(409, { error: { code: "CONFLICT", details: { reason: "PRINTER_FAILED", kind: "CONNECT", detail: "Cannot reach the printer: ECONNREFUSED" } } })).toEqual({
      ok: false,
      reason: "PRINTER_FAILED",
      detail: "Cannot reach the printer: ECONNREFUSED",
    });
    expect(classifyPrint(401, { error: { code: "UNAUTHENTICATED" } })).toEqual({ ok: false, reason: "SESSION" });
    expect(classifyPrint(500, null)).toEqual({ ok: false, reason: "OTHER" });
    expect(classifyPrint(422, { error: { code: "VALIDATION_ERROR" } })).toEqual({ ok: false, reason: "OTHER" });
    // Ответ 200 без ok не считается успехом: чек тогда печатается через браузер.
    expect(classifyPrint(200, {})).toEqual({ ok: false, reason: "OTHER" });
  });
});

describe("тексты печати и страницы «Принтер» (ru и uz-Latn)", () => {
  const placeholders = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();

  it("кассовые тексты есть на обоих языках с одинаковыми подстановками", () => {
    for (const key of ["pos.print.busy", "pos.print.sent", "pos.print.fallback"] as const) {
      expect(messages.ru[key].trim()).not.toBe("");
      expect(messages["uz-Latn"][key].trim()).not.toBe("");
      expect(placeholders(messages["uz-Latn"][key])).toEqual(placeholders(messages.ru[key]));
    }
  });

  it("страница «Принтер»: одинаковые ключи, подстановки и нет пустых строк", () => {
    const ru = printerMessages.ru as Record<string, string>;
    const uz = printerMessages["uz-Latn"] as Record<string, string>;
    expect(Object.keys(uz).sort()).toEqual(Object.keys(ru).sort());
    for (const key of Object.keys(ru)) {
      expect(ru[key].trim()).not.toBe("");
      expect(uz[key].trim()).not.toBe("");
      expect(placeholders(uz[key])).toEqual(placeholders(ru[key]));
    }
  });
});
