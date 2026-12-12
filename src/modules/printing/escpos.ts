// Чек в командах ESC/POS для термопринтеров (Xprinter XP-80T и совместимые). Чистые функции без обращения к системе:
// проверяются тестами без принтера. Что реально напечатает конкретный принтер, проверяется только на самом принтере.

import { qtyUnitLabel } from "@/lib/receipt-line";

export type Codepage = 866 | 1251;
export type PaperWidth = "58" | "80";

// Символов в строке шрифта A: 58 мм — 32, 80 мм — 48.
export const WIDTH_CHARS: Record<PaperWidth, number> = { "58": 32, "80": 48 };

// Номер кодовой страницы в команде ESC t: PC866 — 17, WPC1251 — 46 (у большинства Xprinter).
const CODEPAGE_ID: Record<Codepage, number> = { 866: 17, 1251: 46 };

const ESC = 0x1b;
const GS = 0x1d;
const LF = 0x0a;

// Знаки, которых нет в однобайтовых кодировках принтера (узбекская латиница, типографика), заменяются на ближайшие простые.
const SUBSTITUTE: Record<string, string> = {
  " ": " ",
  "ʻ": "'",
  "ʼ": "'",
  "‘": "'",
  "’": "'",
  "“": '"',
  "”": '"',
  "«": '"',
  "»": '"',
  "–": "-",
  "—": "-",
  "×": "x",
  "…": "...",
  "→": "->",
};

function cyrillicByte(cp: number, codepage: Codepage): number | null {
  if (codepage === 1251) {
    if (cp >= 0x410 && cp <= 0x44f) return 0xc0 + (cp - 0x410);
    if (cp === 0x401) return 0xa8;
    if (cp === 0x451) return 0xb8;
    if (cp === 0x2116) return 0xb9;
    return null;
  }
  if (cp >= 0x410 && cp <= 0x43f) return 0x80 + (cp - 0x410);
  if (cp >= 0x440 && cp <= 0x44f) return 0xe0 + (cp - 0x440);
  if (cp === 0x401) return 0xf0;
  if (cp === 0x451) return 0xf1;
  if (cp === 0x2116) return 0xfc;
  return null;
}

// Текст в байты выбранной кодовой страницы. Неизвестные знаки заменяются на «?», управляющие — отбрасываются.
export function encodeText(text: string, codepage: Codepage): number[] {
  const out: number[] = [];
  for (const raw of text) {
    for (const ch of SUBSTITUTE[raw] ?? raw) {
      const cp = ch.codePointAt(0)!;
      if (cp >= 0x20 && cp <= 0x7e) out.push(cp);
      else if (cp < 0x20 || cp === 0x7f) continue;
      else out.push(cyrillicByte(cp, codepage) ?? 0x3f);
    }
  }
  return out;
}

// Перенос по словам до ширины строки; слишком длинное слово режется.
export function wrap(text: string, width: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.replace(/\r/g, "").split("\n")) {
    let line = "";
    for (let word of paragraph.split(/\s+/).filter(Boolean)) {
      while (word.length > width) {
        if (line) {
          lines.push(line);
          line = "";
        }
        lines.push(word.slice(0, width));
        word = word.slice(width);
      }
      if (!line) line = word;
      else if (line.length + 1 + word.length <= width) line += ` ${word}`;
      else {
        lines.push(line);
        line = word;
      }
    }
    lines.push(line);
  }
  return lines;
}

// Слева текст, справа значение; если не помещается — значение переносится на следующую строку, выровненное вправо.
export function twoColumns(left: string, right: string, width: number): string[] {
  if (left.length + 1 + right.length <= width) return [left + " ".repeat(width - left.length - right.length) + right];
  return [...wrap(left, width), " ".repeat(Math.max(0, width - right.length)) + right];
}

const center = (text: string, width: number) => " ".repeat(Math.max(0, Math.floor((width - text.length) / 2))) + text;

// «2.000» -> «2», «1.500» -> «1,5»
export function qtyText(qty: string): string {
  return qty.includes(".") ? qty.replace(/\.?0+$/, "").replace(".", ",") : qty;
}

// «12500.00» -> «12 500», «12500.50» -> «12 500,50»: разряды пробелом, как на экране.
export function moneyText(value: string): string {
  const [int, frac = "00"] = value.split(".");
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return /^0*$/.test(frac) ? grouped : `${grouped},${frac.padEnd(2, "0").slice(0, 2)}`;
}

// Дата и время по Ташкенту (как на экране кассы).
export function dateTimeText(iso: string): string {
  const d = new Intl.DateTimeFormat("ru-RU", { timeZone: "Asia/Tashkent", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
  return d.replace(",", "");
}

export type PrintableReceipt = {
  number: number;
  createdAt: string;
  total: string;
  items: { name: string; unitCode: string; qty: string; unitPrice: string; lineTotal: string; packageName?: string | null; unitQty?: string }[];
  payments: { method: "CASH" | "CARD" | "COINS" | "DEBT"; amount: string }[];
  // Клиент и его монеты (K2a); строки печатаются, только если переданы подписи в ReceiptLabels.
  customer?: { name: string } | null;
  loyalty?: { accrued: number; welcome: number; balance: number } | null;
  // Остаток долга клиента (насия, H1); печатается, если чек в долг и передана подпись debtBalance.
  debt?: { balance: string } | null;
};

// Вид чека — как у магазина Zaliniya Optom (решение владельца 29.11.2026, DECISIONS.md): название магазина крупно,
// без строк «StoreGo» и «НЕ ФИСКАЛЬНЫЙ», товары разделены пунктиром, внизу телефон магазина (если задан).
export type ReceiptLabels = {
  copy: string;
  title: string; // уже с номером чека: «Чек №7»
  total: string;
  cash: string;
  card: string;
  coins: string;
  debt: string;
  customer?: string;
  earned?: string;
  welcome?: string;
  coinsBalance?: string;
  debtBalance?: string;
  received: string;
  change: string;
  thanks: string;
  // «Murojat uchun:» — подпись над телефоном магазина.
  contact?: string;
  currency: string;
};

// Команды
const init = () => [ESC, 0x40];
const selectCodepage = (cp: Codepage) => [ESC, 0x74, CODEPAGE_ID[cp]];
const align = (n: 0 | 1) => [ESC, 0x61, n];
const bold = (on: boolean) => [ESC, 0x45, on ? 1 : 0];
// Размер символов (GS !): 0x00 — обычный, 0x11 — двойная ширина и высота.
const size = (n: 0x00 | 0x11) => [GS, 0x21, n];
const feed = (n: number) => [ESC, 0x64, n];
// Частичная обрезка бумаги после прогона до ножа.
const cut = () => [GS, 0x56, 0x42, 0x00];

// Открытие денежного ящика: импульс на разъём ящика (ESC p, пин 0, 50 мс включено, 500 мс выключено).
export function drawerBytes(): Uint8Array {
  return Uint8Array.from([ESC, 0x70, 0x00, 0x19, 0xfa]);
}

export type BuildOptions = {
  width: PaperWidth;
  codepage: Codepage;
  labels: ReceiptLabels;
  storeName: string;
  unitLabel: (code: string) => string;
  // Копия чека: метка «КОПИЯ ЧЕКА», без «Принято» и «Сдача».
  copy?: boolean;
  // Сдача (целые сумы), известна только при продаже.
  change?: string;
  // Открыть ящик после печати.
  openDrawer?: boolean;
  // Телефон магазина внизу чека («Murojat uchun: …»); нет — строка не печатается.
  contactPhone?: string | null;
};

export function buildReceiptBytes(receipt: PrintableReceipt, opts: BuildOptions): Uint8Array {
  const w = WIDTH_CHARS[opts.width];
  const { labels: L } = opts;
  const rule = "-".repeat(w);
  const money = (v: string) => `${moneyText(v)} ${L.currency}`;
  const bytes: number[] = [...init(), ...selectCodepage(opts.codepage)];
  const line = (text: string) => bytes.push(...encodeText(text, opts.codepage), LF);
  const lines = (list: string[]) => list.forEach(line);

  // Шапка: название магазина крупно (двойной размер, поэтому перенос по половине ширины).
  bytes.push(...align(1), ...bold(true), ...size(0x11));
  lines(wrap(opts.storeName, Math.floor(w / 2)));
  bytes.push(...size(0x00), ...bold(false));
  if (opts.copy) line(center(`*** ${L.copy} ***`, w));
  line(center(`${L.title} - ${dateTimeText(receipt.createdAt)}`, w));
  bytes.push(...align(0));
  line(rule);

  // Товары разделены пунктиром «- - -», чтобы позиции не сливались.
  const itemSeparator = "- ".repeat(Math.floor(w / 2)).trimEnd();
  receipt.items.forEach((it, index) => {
    if (index > 0) line(itemSeparator);
    lines(wrap(it.name, w));
    lines(twoColumns(`${qtyText(it.qty)} ${qtyUnitLabel(it, opts.unitLabel)} x ${moneyText(it.unitPrice)}`, moneyText(it.lineTotal), w));
  });
  line(rule);

  bytes.push(...bold(true));
  lines(twoColumns(`${L.total.toUpperCase()}:`, money(receipt.total), w));
  bytes.push(...bold(false));
  for (const p of receipt.payments) lines(twoColumns(`${p.method === "CASH" ? L.cash : p.method === "COINS" ? L.coins : p.method === "DEBT" ? L.debt : L.card}:`, money(p.amount), w));

  const cash = receipt.payments.find((p) => p.method === "CASH");
  if (cash && !opts.copy) {
    const change = /^\d{1,12}$/.test(opts.change ?? "") ? BigInt(opts.change!) : BigInt(0);
    const cashWhole = BigInt(cash.amount.split(".")[0] || "0");
    lines(twoColumns(`${L.received}:`, money((cashWhole + change).toString()), w));
    if (change > BigInt(0)) {
      bytes.push(...bold(true));
      lines(twoColumns(`${L.change}:`, money(change.toString()), w));
      bytes.push(...bold(false));
    }
  }
  if (receipt.customer && L.customer) lines(twoColumns(`${L.customer}:`, receipt.customer.name, w));
  if (receipt.loyalty && L.earned && L.welcome && L.coinsBalance) {
    if (receipt.loyalty.accrued > 0) lines(twoColumns(`${L.earned}:`, `+${money(String(receipt.loyalty.accrued))}`, w));
    if (receipt.loyalty.welcome > 0) lines(twoColumns(`${L.welcome}:`, `+${money(String(receipt.loyalty.welcome))}`, w));
    lines(twoColumns(`${L.coinsBalance}:`, money(String(receipt.loyalty.balance)), w));
  }
  if (receipt.debt && L.debtBalance) lines(twoColumns(`${L.debtBalance}:`, money(receipt.debt.balance), w));
  line(rule);
  bytes.push(...align(1));
  line(L.thanks);
  if (opts.contactPhone && L.contact) {
    line(L.contact);
    bytes.push(...bold(true));
    line(opts.contactPhone);
    bytes.push(...bold(false));
  }
  bytes.push(...align(0), ...feed(4), ...cut());
  if (opts.openDrawer) bytes.push(...drawerBytes());
  return Uint8Array.from(bytes);
}

// Тестовая печать: короткий чек со всеми буквами, чтобы проверить кодировку и ширину ленты.
export function buildTestBytes(opts: { width: PaperWidth; codepage: Codepage; title: string; sample: string }): Uint8Array {
  const w = WIDTH_CHARS[opts.width];
  const bytes: number[] = [...init(), ...selectCodepage(opts.codepage), ...align(1), ...bold(true)];
  const line = (text: string) => bytes.push(...encodeText(text, opts.codepage), LF);
  line(opts.title);
  bytes.push(...bold(false), ...align(0));
  line("-".repeat(w));
  for (const l of wrap(opts.sample, w)) line(l);
  line("0123456789".repeat(Math.ceil(w / 10)).slice(0, w));
  line("-".repeat(w));
  bytes.push(...feed(4), ...cut());
  return Uint8Array.from(bytes);
}
