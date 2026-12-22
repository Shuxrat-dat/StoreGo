import { Prisma } from "@/generated/prisma/client";

type PackagePrice = { qty: Prisma.Decimal; salePrice: Prisma.Decimal };

// Цена штуки от упаковки (F1, D87): берётся самая маленькая упаковка (при равном количестве — самая дешёвая),
// её цена делится на количество и округляется вверх до целого сума (150 000 / 76 = 1 973,68 → 1 974), чтобы магазин не терял на округлении.
// Нет упаковок — null.
export function autoPiecePrice(packages: PackagePrice[]): Prisma.Decimal | null {
  const smallest = [...packages].sort((a, b) => a.qty.comparedTo(b.qty) || a.salePrice.comparedTo(b.salePrice))[0];
  if (!smallest) return null;
  return smallest.salePrice.div(smallest.qty).toDecimalPlaces(0, Prisma.Decimal.ROUND_CEIL);
}
