import { Prisma } from "@/generated/prisma/client";
import { assertCan } from "@/lib/permissions";
import { withTenant } from "@/lib/tenant-context";
import type { CurrentUser } from "@/modules/auth/service";
import { encodeText } from "@/modules/printing/escpos";

// Выгрузка весовых товаров для весов (E5a, ответ владельца 01.12.2026: «начинай с файла»). Весы YesPOS «Shtrix Tarozi»
// (Wi‑Fi) — протокол неизвестен, поэтому файл загружается в весы программой производителя. Колонки — предварительные:
// подстроить под программу весов, когда владелец её покажет (Q76).

export type ScaleItem = { plu: string; name: string; price: string };
export type ScaleExport = { items: ScaleItem[]; withoutPlu: string[] };

// Активные весовые товары организации: с PLU — в файл, без PLU — список для владельца (их весы не узнают).
export async function getScaleExport(actor: CurrentUser): Promise<ScaleExport> {
  assertCan(actor, "printer.manage");
  const rows = await withTenant(actor.tenantId, (tx) =>
    tx.product.findMany({
      where: { isWeighed: true, isActive: true, archivedAt: null },
      select: { name: true, plu: true, salePrice: true },
      orderBy: { name: "asc" },
    }),
  );
  const items = rows
    .filter((r) => r.plu)
    .map((r) => ({ plu: r.plu!, name: r.name, price: r.salePrice.toFixed(2) }))
    .sort((a, b) => Number(a.plu) - Number(b.plu) || a.plu.localeCompare(b.plu));
  return { items, withoutPlu: rows.filter((r) => !r.plu).map((r) => r.name) };
}

// Ячейка CSV: формулы Excel (=, +, -, @ в начале) обезвреживаются апострофом, ; " и перевод строки — в кавычках.
function cell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[;"\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

// Цена за кг без копеек, если они нулевые (сум): 9500.00 -> 9500, 9500.50 -> 9500.50.
function priceCell(price: string): string {
  return price.endsWith(".00") ? price.slice(0, -3) : price;
}

const BOM = String.fromCharCode(0xfeff);

// Файл scale.txt для программы YesPOS «AutoDownloadWithCsvFile» (по образцу из архива владельца 19.01.2026): без заголовка,
// UTF-8 с BOM, «;», CRLF. Колонки: PLU;название;;цена ;0;0;0;PLU;0;0;;01.01.01;0;7;11;0;01.01.2001. Смысл колонок после цены
// неизвестен — повторены как в образце. shortcut: кавычек в формате нет, «;» и переводы строк в названии заменяются пробелом.
const cleanName = (name: string) => name.replace(/[;\r\n\s]+/g, " ").trim();
const yesPosLine = (plu: string, name: string, price: string) =>
  [plu, name, "", `${priceCell(price)} `, "0", "0", "0", plu, "0", "0", "", "01.01.01", "0", "7", "11", "0", "01.01.2001"].join(";");

export function scaleExportYesPos(items: ScaleItem[]): string {
  const lines = items.map((i) => yesPosLine(i.plu, cleanName(i.name), i.price));
  return BOM + lines.join("\r\n") + (lines.length ? "\r\n" : "");
}

// scale.txt для программы-отправщика (шаг 2): те же 17 колонок, но с настройками и отчётом. На весы ничего не отправляет.
// Настройки не подтверждены на весах (см. Q79): priceMultiplier — масштаб цены (1000 в файле: 1000 сум или 10,00), по умолчанию 1;
// encoding — utf8-bom (по умолчанию) или win1251; maxNameLength — лимит названия на весах, не известен, без настройки не режем.
// Цена: Decimal, цена × priceMultiplier, округление до 2 знаков half-up, нулевые копейки отбрасываются как в E5a.
// shortcut: win1251 заменяет знаки вне таблицы (например узбекские ʻ и ʼ) на «'» или «?», отдельного предупреждения нет.
export type ScaleFileOptions = { priceMultiplier?: string; encoding?: "utf8-bom" | "win1251"; maxNameLength?: number };
export type ScaleSkip = { plu: string; name: string; reason: "NO_PLU" | "DUPLICATE_PLU" };
export type ScaleWarning = { plu: string; name: string; reason: "NAME_TRUNCATED" | "ZERO_PRICE" };
export type ScaleFile = { bytes: Uint8Array; written: number; skipped: ScaleSkip[]; warnings: ScaleWarning[] };

export function buildYesPosFile(items: ScaleItem[], opts: ScaleFileOptions = {}): ScaleFile {
  const multiplier = new Prisma.Decimal(opts.priceMultiplier ?? "1");
  if (!multiplier.isFinite() || multiplier.lte(0)) throw new Error("priceMultiplier must be a positive number");
  const max = opts.maxNameLength;
  if (max !== undefined && (!Number.isInteger(max) || max < 1)) throw new Error("maxNameLength must be a positive integer");

  const seen = new Set<string>();
  const skipped: ScaleSkip[] = [];
  const warnings: ScaleWarning[] = [];
  const lines: string[] = [];
  for (const item of items) {
    const plu = item.plu.trim();
    if (!plu) {
      skipped.push({ plu, name: item.name, reason: "NO_PLU" });
      continue;
    }
    if (seen.has(plu)) {
      skipped.push({ plu, name: item.name, reason: "DUPLICATE_PLU" });
      continue;
    }
    seen.add(plu);
    let name = cleanName(item.name);
    if (max !== undefined && Array.from(name).length > max) {
      name = Array.from(name).slice(0, max).join("").trim();
      warnings.push({ plu, name: item.name, reason: "NAME_TRUNCATED" });
    }
    const price = new Prisma.Decimal(item.price).mul(multiplier).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
    if (price.isZero()) warnings.push({ plu, name: item.name, reason: "ZERO_PRICE" });
    lines.push(yesPosLine(plu, name, price.toFixed(2)));
  }

  const text = lines.join("\r\n") + (lines.length ? "\r\n" : "");
  let bytes: Uint8Array;
  if (opts.encoding === "win1251") {
    const out: number[] = [];
    text.split("\r\n").forEach((l, i, all) => out.push(...encodeText(l, 1251), ...(i < all.length - 1 ? [0x0d, 0x0a] : [])));
    bytes = Uint8Array.from(out);
  } else {
    bytes = Buffer.from(BOM + text, "utf8");
  }
  return { bytes, written: lines.length, skipped, warnings };
}

// CSV для Excel: UTF-8 с BOM (кириллица), разделитель «;», строки CRLF — как шаблон импорта товаров.
export function scaleExportCsv(items: ScaleItem[]): string {
  const lines = ["PLU;Name;Price", ...items.map((i) => [i.plu, cell(i.name), priceCell(i.price)].join(";"))];
  return BOM +lines.join("\r\n") + "\r\n";
}
