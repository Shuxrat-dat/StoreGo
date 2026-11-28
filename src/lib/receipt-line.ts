// Подпись количества в строке чека и возврата (F1b): у штуки — единица ("3 шт"),
// у упаковки — её название и сколько в ней базовых единиц ("2 Пачка (76 шт)").
export type ReceiptLineUnit = { unitCode: string; packageName?: string | null; unitQty?: string };

// "76.000" → "76", "2.500" → "2,5".
function shortQty(qty: string): string {
  const [int, frac = ""] = qty.split(".");
  const f = frac.replace(/0+$/, "");
  return f ? `${int},${f}` : int;
}

export function qtyUnitLabel(item: ReceiptLineUnit, unitLabel: (code: string) => string): string {
  if (!item.packageName) return unitLabel(item.unitCode);
  return `${item.packageName} (${shortQty(item.unitQty ?? "1")} ${unitLabel(item.unitCode)})`;
}
