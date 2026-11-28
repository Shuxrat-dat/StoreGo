import { Prisma } from "@/generated/prisma/client";
import { AppError } from "@/lib/errors";
import { assertCan } from "@/lib/permissions";
import { withTenant } from "@/lib/tenant-context";
import type { CurrentUser } from "@/modules/auth/service";
import { recordAudit } from "@/modules/audit/service";
import { isQuantityAllowed } from "@/modules/catalog/schema";
import { applyMovement, lockNumbering, lockProduct, totalQty } from "@/modules/inventory/queries";
import { createPurchaseSchema, createSupplierSchema } from "./schema";

const ZERO = new Prisma.Decimal(0);

// Средневзвешенная себестоимость (ARCHITECTURE.md): при остатке ≤ 0 берётся цена прихода (Q8, по умолчанию).
export function nextAvgCost(
  oldQty: Prisma.Decimal,
  oldAvg: Prisma.Decimal,
  inQty: Prisma.Decimal,
  inCost: Prisma.Decimal,
): Prisma.Decimal {
  if (oldQty.lte(ZERO)) return inCost.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
  return oldQty
    .mul(oldAvg)
    .plus(inQty.mul(inCost))
    .div(oldQty.plus(inQty))
    .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

function todayInTashkent(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tashkent" }).format(new Date());
}

// --- Поставщики ---

export async function getSuppliers(actor: CurrentUser) {
  assertCan(actor, "stock.manage");
  const rows = await withTenant(actor.tenantId, (tx) => tx.supplier.findMany({ orderBy: { name: "asc" } }));
  return { items: rows.map((s) => ({ id: s.id, name: s.name, phone: s.phone })) };
}

export async function createSupplier(actor: CurrentUser, raw: unknown) {
  assertCan(actor, "stock.manage");
  const input = createSupplierSchema.parse(raw);
  const s = await withTenant(actor.tenantId, (tx) =>
    tx.supplier.create({ data: { tenantId: actor.tenantId, name: input.name, phone: input.phone ?? null } }),
  );
  return { id: s.id, name: s.name, phone: s.phone };
}

// --- Приход ---

// Одна транзакция: приход + позиции + движения + остаток + средняя себестоимость.
export async function createPurchase(actor: CurrentUser, raw: unknown) {
  assertCan(actor, "stock.manage");
  if (!actor.storeId) throw new AppError("VALIDATION_ERROR", "User has no store");
  const storeId = actor.storeId;
  const input = createPurchaseSchema.parse(raw);

  return withTenant(actor.tenantId, async (tx) => {
    if (input.supplierId) {
      const supplier = await tx.supplier.findUnique({ where: { id: input.supplierId } });
      if (!supplier) throw new AppError("NOT_FOUND", "Supplier not found");
    }

    await lockNumbering(tx, actor.tenantId, "purchase");
    const last = await tx.purchase.aggregate({ _max: { number: true } });
    const purchase = await tx.purchase.create({
      data: {
        tenantId: actor.tenantId,
        storeId,
        supplierId: input.supplierId ?? null,
        number: (last._max.number ?? 0) + 1,
        date: new Date(`${input.date ?? todayInTashkent()}T00:00:00Z`),
        createdBy: actor.id,
      },
    });

    let total = ZERO;
    for (const item of input.items) {
      const product = await lockProduct(tx, item.productId);
      if (!product) throw new AppError("NOT_FOUND", "Product not found");
      // Архивный товар (G2) не принимается: сначала вернуть из архива.
      if (product.archived_at) throw new AppError("VALIDATION_ERROR", "Product is archived", { reason: "PRODUCT_ARCHIVED" });
      const qty = new Prisma.Decimal(item.qty);
      if (qty.lte(ZERO) || !isQuantityAllowed(product.allows_fraction, item.qty)) {
        throw new AppError("VALIDATION_ERROR", "Quantity is not allowed for the product unit");
      }
      const cost = new Prisma.Decimal(item.unitCost);

      const avg = nextAvgCost(await totalQty(tx, product.id), new Prisma.Decimal(product.avg_cost), qty, cost);
      await tx.product.update({ where: { id: product.id }, data: { avgCost: avg } });
      await tx.purchaseItem.create({
        data: { tenantId: actor.tenantId, purchaseId: purchase.id, productId: product.id, qty, unitCost: cost },
      });
      await applyMovement(tx, {
        tenantId: actor.tenantId,
        storeId,
        productId: product.id,
        type: "PURCHASE",
        qty,
        unitCost: cost,
        refType: "purchase",
        refId: purchase.id,
        createdBy: actor.id,
      });
      total = total.plus(qty.mul(cost));
    }

    const totalText = total.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toFixed(2);
    // Приход в долг (H4, D95): неоплаченная часть не больше суммы прихода, нужен поставщик; срок — только при долге.
    const debt = new Prisma.Decimal(input.debtAmount ?? "0");
    if (debt.gt(ZERO)) {
      if (!input.supplierId) throw new AppError("VALIDATION_ERROR", "Debt needs a supplier", { reason: "PURCHASE_DEBT_NO_SUPPLIER" });
      if (debt.gt(new Prisma.Decimal(totalText))) throw new AppError("VALIDATION_ERROR", "Debt exceeds the purchase total", { reason: "PURCHASE_DEBT_TOO_BIG" });
    }
    const dueDate = debt.gt(ZERO) && input.dueDate ? new Date(`${input.dueDate}T00:00:00Z`) : null;
    if (debt.gt(ZERO)) await tx.purchase.update({ where: { id: purchase.id }, data: { debtAmount: debt, dueDate } });
    await recordAudit(tx, actor, {
      action: "purchase.create",
      entity: "purchase",
      entityId: purchase.id,
      details: { number: purchase.number, itemsCount: input.items.length, total: totalText, ...(debt.gt(ZERO) ? { debt: debt.toFixed(2) } : {}) },
    });
    return {
      id: purchase.id,
      number: purchase.number,
      date: purchase.date.toISOString().slice(0, 10),
      supplierId: purchase.supplierId,
      itemsCount: input.items.length,
      total: totalText,
      debtAmount: debt.toFixed(2),
      dueDate: dueDate ? dueDate.toISOString().slice(0, 10) : null,
    };
  });
}

// Последние 50 приходов магазина пользователя.
export async function listPurchases(actor: CurrentUser) {
  assertCan(actor, "stock.manage");
  if (!actor.storeId) return { items: [] };
  const storeId = actor.storeId;
  const rows = await withTenant(actor.tenantId, (tx) =>
    tx.purchase.findMany({
      where: { storeId },
      orderBy: { number: "desc" },
      take: 50,
      include: { supplier: { select: { name: true } }, items: { select: { qty: true, unitCost: true } } },
    }),
  );
  return {
    items: rows.map((p) => ({
      id: p.id,
      number: p.number,
      date: p.date.toISOString().slice(0, 10),
      supplierName: p.supplier?.name ?? null,
      itemsCount: p.items.length,
      total: p.items
        .reduce((sum, i) => sum.plus(i.qty.mul(i.unitCost)), ZERO)
        .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
        .toFixed(2),
      debtAmount: p.debtAmount.toFixed(2),
      dueDate: p.dueDate ? p.dueDate.toISOString().slice(0, 10) : null,
    })),
  };
}
