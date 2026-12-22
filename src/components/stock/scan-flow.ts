// Логика прихода со сканера: что считать штрихкодом, как добавлять и объединять строки. Без React — покрыто тестами.

export type PurchaseRow = { productId: string; qty: string; unitCost: string };
export type ScanProduct = { id: string; name: string; unitCode: string };

const BARCODE_RE = /^[0-9A-Za-z-]{4,32}$/;

// Только цифры, 4–32 знака: типичный штрихкод (EAN-13, EAN-8, UPC и т. п.).
export const isDigitBarcode = (s: string): boolean => /^\d{4,32}$/.test(s);
// Допустимый по правилам каталога код (цифры, латиница, дефис) с хотя бы одной цифрой.
export const isPossibleBarcode = (s: string): boolean => BARCODE_RE.test(s) && /\d/.test(s);

function toMilli(value: string): bigint | null {
  const m = /^(\d{1,9})(?:[.,](\d{1,3}))?$/.exec(value.trim());
  if (!m) return null;
  return BigInt(m[1]) * BigInt(1000) + BigInt((m[2] ?? "").padEnd(3, "0"));
}

// "1" -> "2", "1,5" -> "2,5"; пустое или неразборчивое -> "1".
export function incrementQty(qty: string): string {
  const milli = toMilli(qty);
  if (milli === null) return "1";
  const next = milli + BigInt(1000);
  const whole = next / BigInt(1000);
  const frac = next % BigInt(1000);
  return frac === BigInt(0) ? String(whole) : `${whole},${String(frac).padStart(3, "0").replace(/0+$/, "")}`;
}

// Добавляет отсканированный товар. Уже есть в списке — количество +1. Новая строка штучного товара сразу с количеством 1.
export function addScanned(rows: PurchaseRow[], product: ScanProduct): { rows: PurchaseRow[]; index: number; isNew: boolean } {
  const existing = rows.findIndex((r) => r.productId === product.id);
  if (existing >= 0) {
    return { rows: rows.map((r, i) => (i === existing ? { ...r, qty: incrementQty(r.qty) } : r)), index: existing, isNew: false };
  }
  const row: PurchaseRow = { productId: product.id, qty: product.unitCode === "pcs" ? "1" : "", unitCost: "" };
  return { rows: [...rows, row], index: rows.length, isNew: true };
}

// Подсказки по названию: сначала начинающиеся с запроса, затем содержащие.
export function matchByName<T extends { name: string }>(products: T[], query: string, limit = 8): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const starts: T[] = [];
  const contains: T[] = [];
  for (const p of products) {
    const name = p.name.toLowerCase();
    if (name.startsWith(q)) starts.push(p);
    else if (name.includes(q)) contains.push(p);
  }
  return [...starts, ...contains].slice(0, limit);
}
