import type { TenantTx } from "@/lib/tenant-context";
import { recordAudit } from "@/modules/audit/service";
import type { CurrentUser } from "@/modules/auth/service";
import { autoPiecePrice } from "./package-price";

export type PriceChange = { name: string; from: string; to: string };

// Пересчитывает цену штуки, если у товара включена автоматическая цена (F1, D87). Вызывается внутри withTenant
// после изменения упаковок. Цена изменилась — запись в журнал (как при ручной смене цены); уведомление ставит вызывающий после транзакции.
// Последнюю упаковку удалили — автоматическая цена выключается, последняя цена остаётся.
export async function syncAutoPrice(tx: TenantTx, actor: CurrentUser, productId: string): Promise<PriceChange | null> {
  const product = await tx.product.findUniqueOrThrow({
    where: { id: productId },
    select: { name: true, salePrice: true, salePriceAuto: true, packages: { select: { qty: true, salePrice: true } } },
  });
  if (!product.salePriceAuto) return null;
  const price = autoPiecePrice(product.packages);
  if (!price) {
    await tx.product.update({ where: { id: productId }, data: { salePriceAuto: false } });
    return null;
  }
  if (price.equals(product.salePrice)) return null;
  await tx.product.update({ where: { id: productId }, data: { salePrice: price } });
  const change = { name: product.name, from: product.salePrice.toFixed(2), to: price.toFixed(2) };
  await recordAudit(tx, actor, { action: "product.price", entity: "product", entityId: productId, details: change });
  return change;
}
