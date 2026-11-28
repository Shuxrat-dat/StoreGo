import { Prisma } from "@/generated/prisma/client";
import { AppError } from "@/lib/errors";
import { assertCan, can } from "@/lib/permissions";
import { withTenant } from "@/lib/tenant-context";
import type { CurrentUser } from "@/modules/auth/service";
import { resolveScaleProfile } from "@/modules/equipment/scale";
import { lowStockRows } from "./queries";
import { listMovementsSchema, listStockSchema } from "./schema";

function requireStore(actor: CurrentUser): string {
  if (!actor.storeId) throw new AppError("VALIDATION_ERROR", "User has no store");
  return actor.storeId;
}

// Остатки магазина пользователя по активным товарам. Закупочная цена — только с правом cost.view.
export async function listStock(actor: CurrentUser, raw: unknown) {
  assertCan(actor, "catalog.view");
  const storeId = requireStore(actor);
  const query = listStockSchema.parse(raw);
  const includeCost = can(actor, "cost.view");
  const rows = await withTenant(actor.tenantId, (tx) =>
    tx.product.findMany({
      where: {
        isActive: true,
        ...(query.search ? { name: { contains: query.search, mode: "insensitive" as const } } : {}),
      },
      select: {
        id: true,
        name: true,
        salePrice: true,
        minStock: true,
        avgCost: includeCost,
        unit: { select: { code: true } },
        stockBalances: { where: { storeId }, select: { qty: true } },
      },
      orderBy: { name: "asc" },
      take: 500,
    }),
  );
  const items = rows
    .map((p) => {
      const qty = p.stockBalances[0]?.qty ?? new Prisma.Decimal(0);
      return {
        productId: p.id,
        name: p.name,
        unitCode: p.unit.code,
        qty: qty.toFixed(3),
        salePrice: p.salePrice.toFixed(2),
        minStock: p.minStock.toFixed(3),
        low: p.minStock.gt(0) && qty.lte(p.minStock),
        ...(includeCost && p.avgCost ? { avgCost: p.avgCost.toFixed(2) } : {}),
      };
    })
    .filter((i) => query.negative !== "true" || new Prisma.Decimal(i.qty).isNegative());
  return { items };
}

// Данные для экрана кассы: активные товары с ценой, единицей, штрихкодами и остатком магазина, и категории.
// Закупочная цена сюда не попадает.
export async function getPosCatalog(actor: CurrentUser) {
  assertCan(actor, "catalog.view");
  const storeId = requireStore(actor);
  const { products, categories } = await withTenant(actor.tenantId, async (tx) => ({
    products: await tx.product.findMany({
      // Товары без цены (цена 0, готовая база B4) на кассу не попадают: иначе они вытесняют продаваемые из лимита в 2000 товаров.
      where: { isActive: true, salePrice: { gt: 0 } },
      select: {
        id: true,
        name: true,
        categoryId: true,
        plu: true,
        salePrice: true,
        imageUrl: true,
        unit: { select: { code: true, allowsFraction: true } },
        // Штрихкоды самого товара (штука); штрихкоды упаковок — в packages (F1b).
        barcodes: { where: { packageId: null }, select: { code: true } },
        packages: {
          select: { id: true, name: true, qty: true, salePrice: true, barcodes: { select: { code: true } } },
          orderBy: [{ qty: "asc" }, { id: "asc" }],
        },
        stockBalances: { where: { storeId }, select: { qty: true } },
      },
      orderBy: { name: "asc" },
      take: 2000,
    }),
    categories: await tx.category.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } }),
  }));
  return {
    categories,
    // Формат весовой этикетки магазина (T23): касса сама разбирает скан и ищет товар по PLU. Нет профиля — null.
    scaleProfile: await resolveScaleProfile(actor.tenantId, actor.storeId),
    products: products.map((p) => ({
      id: p.id,
      name: p.name,
      categoryId: p.categoryId,
      plu: p.plu,
      unitCode: p.unit.code,
      allowsFraction: p.unit.allowsFraction,
      salePrice: p.salePrice.toFixed(2),
      imageUrl: p.imageUrl,
      qty: (p.stockBalances[0]?.qty ?? new Prisma.Decimal(0)).toFixed(3),
      barcodes: p.barcodes.map((b) => b.code),
      // Упаковки (F1b): скан штрихкода упаковки добавляет упаковку по её цене; qty — базовых единиц в упаковке.
      packages: p.packages.map((k) => ({
        id: k.id,
        name: k.name,
        qty: k.qty.toFixed(3),
        salePrice: k.salePrice.toFixed(2),
        barcodes: k.barcodes.map((b) => b.code),
      })),
    })),
  };
}

export type PosProduct = Awaited<ReturnType<typeof getPosCatalog>>["products"][number];
export type PosCategory = Awaited<ReturnType<typeof getPosCatalog>>["categories"][number];

// Товары, которых мало: остаток не больше минимального (минимум > 0). Закупочных цен здесь нет.
export async function listLowStock(actor: CurrentUser) {
  assertCan(actor, "stock.manage");
  const storeId = requireStore(actor);
  const rows = await withTenant(actor.tenantId, (tx) => lowStockRows(tx, storeId));
  return {
    items: rows.map((r) => ({
      productId: r.id,
      name: r.name,
      unitCode: r.unit_code,
      qty: r.qty.toFixed(3),
      minStock: r.min_stock.toFixed(3),
    })),
    total: rows.length,
  };
}

// История движений товара в магазине пользователя (последние 200).
export async function listMovements(actor: CurrentUser, raw: unknown) {
  assertCan(actor, "stock.manage");
  const storeId = requireStore(actor);
  const { productId } = listMovementsSchema.parse(raw);
  const rows = await withTenant(actor.tenantId, (tx) =>
    tx.stockMovement.findMany({
      where: { storeId, productId },
      orderBy: { createdAt: "desc" },
      take: 200,
    }),
  );
  const includeCost = can(actor, "cost.view");
  return {
    items: rows.map((m) => ({
      id: m.id,
      type: m.type,
      qty: m.qty.toFixed(3),
      ...(includeCost && m.unitCost ? { unitCost: m.unitCost.toFixed(2) } : {}),
      refType: m.refType,
      refId: m.refId,
      createdAt: m.createdAt.toISOString(),
    })),
  };
}

// Пересчёт кэша остатков магазина из журнала движений. Возвращает, сколько строк было исправлено.
export async function recalculateStock(actor: CurrentUser) {
  assertCan(actor, "stock.manage");
  const storeId = requireStore(actor);
  return withTenant(actor.tenantId, async (tx) => {
    const sums = await tx.stockMovement.groupBy({ by: ["productId"], where: { storeId }, _sum: { qty: true } });
    const balances = await tx.stockBalance.findMany({ where: { storeId } });
    const expected = new Map(sums.map((s) => [s.productId, s._sum.qty ?? new Prisma.Decimal(0)]));
    let fixed = 0;
    for (const b of balances) {
      const target = expected.get(b.productId) ?? new Prisma.Decimal(0);
      expected.delete(b.productId);
      if (!b.qty.equals(target)) {
        await tx.stockBalance.update({ where: { id: b.id }, data: { qty: target } });
        fixed++;
      }
    }
    for (const [productId, qty] of expected) {
      await tx.stockBalance.create({ data: { tenantId: actor.tenantId, storeId, productId, qty } });
      fixed++;
    }
    return { fixed };
  });
}
