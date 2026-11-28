import { Prisma } from "@/generated/prisma/client";
import { AppError } from "@/lib/errors";
import { assertCan } from "@/lib/permissions";
import { withTenant, type TenantTx } from "@/lib/tenant-context";
import type { CurrentUser } from "@/modules/auth/service";
import { tryEnqueueEvent } from "@/modules/notifications/events";
import { syncAutoPrice, type PriceChange } from "./auto-price";
import { createPackageSchema, idParamSchema, isQuantityAllowed, updatePackageSchema } from "./schema";
import { getProduct } from "./service";

// Фасовки товара (F1 шаг а, D87). Права — catalog.edit (владелец, администратор), проверяются на сервере.
// Каждая операция возвращает карточку товара целиком (с пересчитанной ценой штуки).

const ONE = new Prisma.Decimal(1);

async function loadProduct(tx: TenantTx, productId: string) {
  const product = await tx.product.findUnique({
    where: { id: productId },
    select: { id: true, isWeighed: true, unit: { select: { allowsFraction: true } } },
  });
  if (!product) throw new AppError("NOT_FOUND", "Product not found");
  // Весовой товар продаётся по весу с этикетки; упаковки у него пока не предусмотрены.
  if (product.isWeighed) throw new AppError("VALIDATION_ERROR", "Packages are not available for weighed products", { reason: "PACKAGE_WEIGHED" });
  return product;
}

function assertQty(allowsFraction: boolean, qty: string) {
  if (!isQuantityAllowed(allowsFraction, qty) || !new Prisma.Decimal(qty).gt(ONE)) {
    throw new AppError("VALIDATION_ERROR", "Package quantity must be greater than 1 (whole for this unit)", { reason: "PACKAGE_QTY" });
  }
}

// Штрихкоды упаковки задаются списком целиком. Штрихкод, который уже есть у этого же товара (например, код пачки
// был записан на самом товаре), переносится на упаковку; штрихкод другого товара — 409 CONFLICT.
async function setPackageBarcodes(tx: TenantTx, tenantId: string, productId: string, packageId: string, codes: string[]) {
  const wanted = [...new Set(codes)];
  await tx.barcode.deleteMany({ where: { packageId, code: { notIn: wanted } } });
  for (const code of wanted) {
    const existing = await tx.barcode.findUnique({ where: { tenantId_code: { tenantId, code } }, select: { id: true, productId: true } });
    if (existing && existing.productId !== productId) throw new AppError("CONFLICT", "Barcode already exists", { reason: "BARCODE_TAKEN", code });
    if (existing) await tx.barcode.update({ where: { id: existing.id }, data: { packageId } });
    else await tx.barcode.create({ data: { tenantId, productId, packageId, code } });
  }
}

async function notifyPrice(actor: CurrentUser, change: PriceChange | null) {
  if (change && actor.storeId) await tryEnqueueEvent(actor.tenantId, actor.storeId, { event: "price_change", ...change, by: actor.fullName });
}

export async function createPackage(actor: CurrentUser, rawProductId: unknown, raw: unknown) {
  assertCan(actor, "catalog.edit");
  const productId = idParamSchema.parse(rawProductId);
  const input = createPackageSchema.parse(raw);
  const change = await withTenant(actor.tenantId, async (tx) => {
    const product = await loadProduct(tx, productId);
    assertQty(product.unit.allowsFraction, input.qty);
    const pkg = await tx.productPackage.create({
      data: { tenantId: actor.tenantId, productId, name: input.name, qty: input.qty, salePrice: input.salePrice },
    });
    await setPackageBarcodes(tx, actor.tenantId, productId, pkg.id, input.barcodes);
    return syncAutoPrice(tx, actor, productId);
  });
  await notifyPrice(actor, change);
  return getProduct(actor, productId);
}

export async function updatePackage(actor: CurrentUser, rawProductId: unknown, rawPackageId: unknown, raw: unknown) {
  assertCan(actor, "catalog.edit");
  const productId = idParamSchema.parse(rawProductId);
  const packageId = idParamSchema.parse(rawPackageId);
  const input = updatePackageSchema.parse(raw);
  const change = await withTenant(actor.tenantId, async (tx) => {
    const product = await loadProduct(tx, productId);
    const pkg = await tx.productPackage.findFirst({ where: { id: packageId, productId }, select: { id: true } });
    if (!pkg) throw new AppError("NOT_FOUND", "Package not found");
    if (input.qty !== undefined) assertQty(product.unit.allowsFraction, input.qty);
    const { barcodes, ...data } = input;
    if (Object.keys(data).length) await tx.productPackage.update({ where: { id: packageId }, data });
    if (barcodes) await setPackageBarcodes(tx, actor.tenantId, productId, packageId, barcodes);
    return syncAutoPrice(tx, actor, productId);
  });
  await notifyPrice(actor, change);
  return getProduct(actor, productId);
}

// Удаление упаковки удаляет и её штрихкоды (каскад в БД). Проданные упаковки появятся в F1b — тогда удаление
// проданной упаковки будет запрещено так же, как удаление проданного товара.
export async function deletePackage(actor: CurrentUser, rawProductId: unknown, rawPackageId: unknown) {
  assertCan(actor, "catalog.edit");
  const productId = idParamSchema.parse(rawProductId);
  const packageId = idParamSchema.parse(rawPackageId);
  const change = await withTenant(actor.tenantId, async (tx) => {
    const { count } = await tx.productPackage.deleteMany({ where: { id: packageId, productId } });
    if (!count) throw new AppError("NOT_FOUND", "Package not found");
    return syncAutoPrice(tx, actor, productId);
  });
  await notifyPrice(actor, change);
  return getProduct(actor, productId);
}
