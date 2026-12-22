import { parseWeighted, type WeightedProfile } from "@/lib/weighted-barcode";
import type { PosProduct } from "@/modules/inventory/service";

// Скан весовой этикетки на кассе (T23): код разбирается по профилю магазина, товар ищется по PLU (без ведущих нулей),
// количество берётся с этикетки. Если на этикетке сумма, вес = сумма / цена товара, целыми числами (BigInt), с округлением до грамма.
export type WeightedScan =
  | { kind: "none" } // это не весовая этикетка этого магазина: дальше обычный поиск
  | { kind: "unknown"; plu: string } // этикетка распознана, но товара с таким кодом на весах нет на кассе
  | { kind: "ok"; product: PosProduct; qtyMilli: number };

const digitsOf = (decimal: string) => BigInt(decimal.replace(".", ""));

export function resolveWeightedScan(code: string, profile: WeightedProfile | null, products: PosProduct[]): WeightedScan {
  if (!profile) return { kind: "none" };
  const parsed = parseWeighted(code.trim(), profile);
  if (!parsed) return { kind: "none" };
  const plu = parsed.plu.replace(/^0+/, "");
  const product = plu ? products.find((p) => p.plu === plu) : undefined;
  if (!product) return { kind: "unknown", plu: plu || parsed.plu };

  let qtyMilli: bigint;
  if (parsed.kind === "weight") {
    qtyMilli = digitsOf(parsed.value); // "1.250" -> 1250
  } else {
    const price = digitsOf(product.salePrice); // "12000.00" -> 1200000 (в тийинах)
    const sum = digitsOf(parsed.value); // "15000.00" -> 1500000
    if (price <= BigInt(0)) return { kind: "unknown", plu };
    qtyMilli = (sum * BigInt(2000) + price) / (price * BigInt(2)); // сумма / цена в граммах, округление half-up
  }
  if (qtyMilli <= BigInt(0) || qtyMilli > BigInt(9_999_999)) return { kind: "unknown", plu };
  return { kind: "ok", product, qtyMilli: Number(qtyMilli) };
}
