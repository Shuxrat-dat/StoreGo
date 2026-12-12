import { Prisma } from "@/generated/prisma/client";
import { encodeText } from "@/modules/printing/escpos";

// Чистая часть выгрузки для весов: без базы и сети, поэтому её подключает и программа scripts/scale-sync (D104).

export type ScaleItem = { plu: string; name: string; price: string };

export const BOM = String.fromCharCode(0xfeff);

// Цена за кг без копеек, если они нулевые (сум): 9500.00 -> 9500, 9500.50 -> 9500.50.
export function priceCell(price: string): string {
  return price.endsWith(".00") ? price.slice(0, -3) : price;
}

export const cleanName = (name: string) => name.replace(/[;\r\n\s]+/g, " ").trim();

export const yesPosLine = (plu: string, name: string, price: string) =>
  [plu, name, "", `${priceCell(price)} `, "0", "0", "0", plu, "0", "0", "", "01.01.01", "0", "7", "11", "0", "01.01.2001"].join(";");

// scale.txt для программы-отправщика (шаг 2): 17 колонок, настройки и отчёт. На весы ничего не отправляет.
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
