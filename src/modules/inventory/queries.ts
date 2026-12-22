import { Prisma } from "@/generated/prisma/client";
import type { TenantTx } from "@/lib/tenant-context";

// Все функции вызываются внутри withTenant (RLS по app.tenant_id).

export type MovementInput = {
  tenantId: string;
  storeId: string;
  productId: string;
  type: "PURCHASE" | "SALE" | "WRITE_OFF" | "RETURN" | "ADJUST";
  qty: Prisma.Decimal; // со знаком: приход «+», продажа «−»
  unitCost: Prisma.Decimal | null;
  refType: string | null;
  refId: string | null;
  createdBy: string;
};

// Движение + изменение кэша остатка в одной транзакции. Остаток меняется атомарным
// UPDATE (qty = qty + x), а не «прочитал-посчитал-записал» — безопасно при параллельных операциях.
export async function applyMovement(tx: TenantTx, m: MovementInput): Promise<void> {
  await tx.stockMovement.create({
    data: {
      tenantId: m.tenantId,
      storeId: m.storeId,
      productId: m.productId,
      type: m.type,
      qty: m.qty,
      unitCost: m.unitCost,
      refType: m.refType,
      refId: m.refId,
      createdBy: m.createdBy,
    },
  });
  await tx.$executeRaw`
    INSERT INTO stock_balances (tenant_id, store_id, product_id, qty, updated_at)
    VALUES (${m.tenantId}::uuid, ${m.storeId}::uuid, ${m.productId}::uuid, ${m.qty}::numeric, now())
    ON CONFLICT (store_id, product_id)
    DO UPDATE SET qty = stock_balances.qty + EXCLUDED.qty, updated_at = now()`;
}

// Блокирует строку товара до конца транзакции (средняя себестоимость меняется последовательно).
export async function lockProduct(tx: TenantTx, productId: string) {
  const rows = await tx.$queryRaw<{ id: string; avg_cost: Prisma.Decimal; allows_fraction: boolean; is_active: boolean; archived_at: Date | null }[]>`
    SELECT p.id, p.avg_cost, u.allows_fraction, p.is_active, p.archived_at
    FROM products p JOIN units u ON u.id = p.unit_id
    WHERE p.id = ${productId}::uuid
    FOR UPDATE OF p`;
  return rows[0] ?? null;
}

// Суммарный остаток товара по всем магазинам tenant (для средневзвешенной себестоимости).
export async function totalQty(tx: TenantTx, productId: string): Promise<Prisma.Decimal> {
  const agg = await tx.stockBalance.aggregate({ where: { productId }, _sum: { qty: true } });
  return agg._sum.qty ?? new Prisma.Decimal(0);
}

// Номер документа внутри tenant: блокировка на время транзакции, затем max + 1.
export async function lockNumbering(tx: TenantTx, tenantId: string, kind: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${tenantId}:${kind}`}))`;
}

export type LowStockRow = { id: string; name: string; unit_code: string; qty: Prisma.Decimal; min_stock: Prisma.Decimal };

// Активные товары с минимумом > 0, у которых остаток магазина не больше минимума (нет строки остатка = 0).
// Сначала самая большая нехватка. Вызывается внутри withTenant (RLS по tenant).
export async function lowStockRows(tx: TenantTx, storeId: string) {
  return tx.$queryRaw<LowStockRow[]>`
    SELECT p.id, p.name, u.code AS unit_code, COALESCE(b.qty, 0) AS qty, p.min_stock
    FROM products p
    JOIN units u ON u.id = p.unit_id
    LEFT JOIN stock_balances b ON b.product_id = p.id AND b.store_id = ${storeId}::uuid
    WHERE p.is_active AND p.min_stock > 0 AND COALESCE(b.qty, 0) <= p.min_stock
    ORDER BY (p.min_stock - COALESCE(b.qty, 0)) DESC, p.name`;
}
