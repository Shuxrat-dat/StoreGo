import type { TenantTx } from "@/lib/tenant-context";

// Все функции вызываются внутри withTenant (RLS по app.tenant_id).

export const findUnit = (tx: TenantTx, id: string) => tx.unit.findUnique({ where: { id } });
export const findCategory = (tx: TenantTx, id: string) => tx.category.findUnique({ where: { id } });
export const findProduct = (tx: TenantTx, id: string) => tx.product.findUnique({ where: { id } });

export const listUnits = (tx: TenantTx) => tx.unit.findMany({ orderBy: { code: "asc" } });
export const listCategories = (tx: TenantTx) => tx.category.findMany({ orderBy: { name: "asc" } });

// Закупочная цена выбирается из БД только если includeCost (на уровне запроса).
export function productSelect(includeCost: boolean) {
  return {
    id: true,
    name: true,
    categoryId: true,
    unitId: true,
    isWeighed: true,
    plu: true,
    salePrice: true,
    salePriceAuto: true,
    minStock: true,
    avgCost: includeCost,
    isActive: true,
    archivedAt: true,
    imageUrl: true,
    unit: { select: { code: true, allowsFraction: true } },
    // Штрихкоды самого товара (штуки); штрихкоды упаковок — в packages (F1).
    barcodes: { where: { packageId: null }, select: { code: true }, orderBy: { code: "asc" as const } },
    packages: {
      select: {
        id: true,
        name: true,
        qty: true,
        salePrice: true,
        barcodes: { select: { code: true }, orderBy: { code: "asc" as const } },
      },
      orderBy: [{ qty: "asc" as const }, { id: "asc" as const }],
    },
  };
}
