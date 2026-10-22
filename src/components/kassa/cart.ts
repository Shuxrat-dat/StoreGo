import { groupThousands } from "@/lib/format";
// Корзина кассы. Количество — тысячные доли (1,5 кг = 1500), суммы — в тийинах через BigInt (без float).
// Итог и строки считаются так же, как на сервере (src/modules/sales/service.ts), сервер всё равно пересчитывает.

export type CartLine = { productId: string; qtyMilli: number };

// "16000.00" → BigInt(1600000) тийинов.
export function toTiyin(amount: string): bigint {
  const [int, frac = ""] = amount.split(".");
  return BigInt(int) * BigInt(100) + BigInt((frac + "00").slice(0, 2));
}

// Сумма строки в сумах с округлением до целого вверх от половины (Q9).
export function lineSom(price: string, qtyMilli: number): bigint {
  const num = toTiyin(price) * BigInt(qtyMilli);
  const den = BigInt(100000);
  return (num * BigInt(2) + den) / (BigInt(2) * den);
}

// Шаг кнопок «+/−»: 0,1 для весового и дробного товара, 1 для штучного.
export function stepMilli(allowsFraction: boolean): number {
  return allowsFraction ? 100 : 1000;
}

export function addToCart(lines: CartLine[], productId: string, qtyMilli = 1000): CartLine[] {
  const existing = lines.find((l) => l.productId === productId);
  if (!existing) return [...lines, { productId, qtyMilli }];
  return lines.map((l) => (l.productId === productId ? { ...l, qtyMilli: l.qtyMilli + qtyMilli } : l));
}

export function changeQty(lines: CartLine[], productId: string, deltaMilli: number, minMilli: number): CartLine[] {
  return lines.map((l) => (l.productId === productId ? { ...l, qtyMilli: Math.max(minMilli, l.qtyMilli + deltaMilli) } : l));
}

export function setQty(lines: CartLine[], productId: string, qtyMilli: number): CartLine[] {
  return lines.map((l) => (l.productId === productId ? { ...l, qtyMilli } : l));
}

// "1,5" → 1500. null — неверный формат, ноль или дробь для штучного товара.
export function parseQty(input: string, allowsFraction: boolean): number | null {
  const v = input.trim().replace(",", ".");
  if (!/^\d{1,7}(\.\d{1,3})?$/.test(v)) return null;
  const [int, frac = ""] = v.split(".");
  const milli = Number(int) * 1000 + Number((frac + "000").slice(0, 3));
  if (milli <= 0) return null;
  if (!allowsFraction && milli % 1000 !== 0) return null;
  return milli;
}

// 1500 → "1.500" (формат API).
export function qtyToApi(qtyMilli: number): string {
  return `${Math.floor(qtyMilli / 1000)}.${String(qtyMilli % 1000).padStart(3, "0")}`;
}

// Целые сумы для ввода «Принято» и доли карты: пробелы игнорируются. null — неверный ввод.
export function parseSom(input: string): bigint | null {
  const v = input.replace(/[\s ]/g, "");
  if (!/^\d{1,12}$/.test(v)) return null;
  return BigInt(v);
}

// Целые сумы с разделителем тысяч: 98000 → "98 000".
export function money(value: bigint | number): string {
  return groupThousands(String(value));
}

export function formatQty(qtyMilli: number): string {
  const int = Math.floor(qtyMilli / 1000);
  const frac = String(qtyMilli % 1000).padStart(3, "0").replace(/0+$/, "");
  return frac ? `${int},${frac}` : String(int);
}

// Остаток из API ("12.500", "-2.000") → "12,5", "−2".
export function stockText(qty: string): string {
  const negative = qty.startsWith("-");
  const [int, frac = ""] = qty.replace("-", "").split(".");
  const f = frac.replace(/0+$/, "");
  return `${negative ? "−" : ""}${int}${f ? `,${f}` : ""}`;
}
