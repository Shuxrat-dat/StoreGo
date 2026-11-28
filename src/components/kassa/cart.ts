import { groupThousands } from "@/lib/format";
// Корзина кассы. Количество — тысячные доли (1,5 кг = 1500), суммы — в тийинах через BigInt (без float).
// Итог и строки считаются так же, как на сервере (src/modules/sales/service.ts), сервер всё равно пересчитывает.

// packageId — строка упаковки (F1b): qtyMilli — число упаковок в тысячных, цена — цена упаковки. Нет — базовая единица.
// price — ручная цена строки (G3), "15000.00"; нет — цена из каталога.
export type CartLine = { productId: string; packageId?: string | null; qtyMilli: number; price?: string };

// Ключ строки: товар и упаковка. Штука и пачка одного товара — разные строки. Для штуки ключ — id товара.
export function lineKey(line: { productId: string; packageId?: string | null }): string {
  return line.packageId ? `${line.productId}:${line.packageId}` : line.productId;
}

type PackageLike = { id: string; name: string; qty: string; salePrice: string; barcodes: string[] };
type ProductLike = { id: string; barcodes: string[]; packages?: PackageLike[] };

// Скан: сначала штрихкод самого товара (штука), потом штрихкоды его упаковок.
export function findByBarcode<P extends ProductLike>(products: P[], code: string): { product: P; pkg: PackageLike | null } | null {
  for (const p of products) if (p.barcodes.includes(code)) return { product: p, pkg: null };
  for (const p of products) {
    const pkg = p.packages?.find((k) => k.barcodes.includes(code));
    if (pkg) return { product: p, pkg };
  }
  return null;
}

// «Поштучно» (F1b, D87): одна упаковка из строки превращается в одну штуку того же товара по цене штуки.
// Упаковок в строке не осталось — строка убирается.
export function packageToPiece(lines: CartLine[], key: string): CartLine[] {
  const line = lines.find((l) => lineKey(l) === key);
  if (!line?.packageId) return lines;
  const rest = line.qtyMilli > 1000 ? setQty(lines, key, line.qtyMilli - 1000) : lines.filter((l) => lineKey(l) !== key);
  return addToCart(rest, line.productId);
}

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

export function addToCart(lines: CartLine[], productId: string, qtyMilli = 1000, packageId: string | null = null): CartLine[] {
  const key = lineKey({ productId, packageId });
  const existing = lines.find((l) => lineKey(l) === key);
  if (!existing) return [...lines, packageId ? { productId, packageId, qtyMilli } : { productId, qtyMilli }];
  return lines.map((l) => (lineKey(l) === key ? { ...l, qtyMilli: l.qtyMilli + qtyMilli } : l));
}

// key — ключ строки (lineKey); у штуки совпадает с id товара.
export function changeQty(lines: CartLine[], key: string, deltaMilli: number, minMilli: number): CartLine[] {
  return lines.map((l) => (lineKey(l) === key ? { ...l, qtyMilli: Math.max(minMilli, l.qtyMilli + deltaMilli) } : l));
}

export function setQty(lines: CartLine[], key: string, qtyMilli: number): CartLine[] {
  return lines.map((l) => (lineKey(l) === key ? { ...l, qtyMilli } : l));
}

// Ручная цена строки (G3): null — вернуть цену из каталога.
export function setLinePrice(lines: CartLine[], key: string, price: string | null): CartLine[] {
  return lines.map((l) => {
    if (lineKey(l) !== key) return l;
    if (price !== null) return { ...l, price };
    const rest = { ...l };
    delete rest.price;
    return rest;
  });
}

export function removeLine(lines: CartLine[], key: string): CartLine[] {
  return lines.filter((l) => lineKey(l) !== key);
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
