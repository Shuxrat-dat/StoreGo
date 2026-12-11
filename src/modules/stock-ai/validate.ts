import { Prisma } from "@/generated/prisma/client";
import type { ParsedDocument, ParsedItem } from "./schema";

// Число из текста накладной: пробелы и неразрывные пробелы убираются, запятая = точка. Не число — null.
export function parseNumber(text: string | null | undefined): Prisma.Decimal | null {
  if (text == null) return null;
  const s = text.replace(/[\s ]/g, "").replace(",", ".");
  return /^-?\d+(\.\d+)?$/.test(s) ? new Prisma.Decimal(s) : null;
}

export type Warning = "NO_QTY" | "NO_PRICE" | "BAD_NUMBER" | "LINE_TOTAL_MISMATCH" | "NEGATIVE" | "DOC_TOTAL_MISMATCH";

const ONE = new Prisma.Decimal(1);

// Предупреждения по строке. Цифры не исправляются: сотрудник видит расхождение и решает сам.
// Допуск на округление — 1 сум или 0,1 % суммы строки.
export function checkItem(item: ParsedItem): Warning[] {
  const out: Warning[] = [];
  const qty = parseNumber(item.quantity);
  const price = parseNumber(item.unitPrice);
  const total = parseNumber(item.lineTotal);
  for (const [raw, n] of [[item.quantity, qty], [item.unitPrice, price], [item.lineTotal, total]] as const) {
    if (raw != null && raw !== "" && n === null) out.push("BAD_NUMBER");
  }
  if (qty === null) out.push("NO_QTY");
  if (price === null) out.push("NO_PRICE");
  if ((qty && qty.lte(0)) || (price && price.lt(0)) || (total && total.lt(0))) out.push("NEGATIVE");
  if (qty && price && total) {
    const diff = qty.mul(price).minus(total).abs();
    if (diff.gt(Prisma.Decimal.max(ONE, total.abs().mul("0.001")))) out.push("LINE_TOTAL_MISMATCH");
  }
  return [...new Set(out)];
}

// Сумма всех строк против итога документа (если итог указан и у всех строк известна сумма).
export function checkDocument(doc: ParsedDocument): Warning[] {
  const docTotal = parseNumber(doc.totalAmount);
  if (!docTotal) return [];
  let sum = new Prisma.Decimal(0);
  for (const item of doc.items) {
    const lineTotal = parseNumber(item.lineTotal);
    const qty = parseNumber(item.quantity);
    const price = parseNumber(item.unitPrice);
    const line = lineTotal ?? (qty && price ? qty.mul(price) : null);
    if (!line) return [];
    sum = sum.plus(line);
  }
  return sum.minus(docTotal).abs().gt(Prisma.Decimal.max(ONE, docTotal.abs().mul("0.001"))) ? ["DOC_TOTAL_MISMATCH"] : [];
}
