import { Prisma } from "@/generated/prisma/client";
import type { TenantTx } from "@/lib/tenant-context";

// Долг перед поставщиками (H4, D95). Оплаты гасят сначала самые старые приходы в долг (по дате, затем номеру),
// поэтому у каждого прихода можно посчитать неоплаченный остаток и понять, что просрочено.

const ZERO = new Prisma.Decimal(0);

export type DebtPurchase = { id: string; number: number; date: string; dueDate: string | null; debt: Prisma.Decimal };
export type OpenPurchase = DebtPurchase & { remaining: Prisma.Decimal };

// Распределяет оплаченную сумму по приходам от старых к новым; возвращает приходы с остатком к оплате > 0.
export function allocatePayments(purchases: DebtPurchase[], paid: Prisma.Decimal): OpenPurchase[] {
  let left = paid;
  const sorted = [...purchases].sort((a, b) => (a.date === b.date ? a.number - b.number : a.date < b.date ? -1 : 1));
  const open: OpenPurchase[] = [];
  for (const p of sorted) {
    const covered = Prisma.Decimal.min(left, p.debt);
    left = left.minus(covered);
    const remaining = p.debt.minus(covered);
    if (remaining.gt(ZERO)) open.push({ ...p, remaining });
  }
  return open;
}

type SupplierRow = { supplier_id: string; name: string; debt: Prisma.Decimal; paid: Prisma.Decimal };

// Поставщики магазина с долгом: начислено (приходы в долг), оплачено, остаток.
export async function supplierBalances(tx: TenantTx, storeId: string) {
  const rows = await tx.$queryRaw<SupplierRow[]>`
    SELECT s.id AS supplier_id, s.name,
           coalesce((SELECT sum(p.debt_amount) FROM purchases p WHERE p.supplier_id = s.id AND p.store_id = ${storeId}::uuid), 0) AS debt,
           coalesce((SELECT sum(sp.amount) FROM supplier_payments sp WHERE sp.supplier_id = s.id AND sp.store_id = ${storeId}::uuid), 0) AS paid
    FROM suppliers s`;
  return rows
    .map((r) => ({ supplierId: r.supplier_id, name: r.name, debt: new Prisma.Decimal(r.debt), paid: new Prisma.Decimal(r.paid) }))
    .filter((r) => r.debt.gt(ZERO) || r.paid.gt(ZERO));
}

// Приходы поставщика в долг (магазин) — для распределения оплат.
export async function debtPurchases(tx: TenantTx, storeId: string, supplierId: string): Promise<DebtPurchase[]> {
  const rows = await tx.purchase.findMany({
    where: { storeId, supplierId, debtAmount: { gt: 0 } },
    select: { id: true, number: true, date: true, dueDate: true, debtAmount: true },
  });
  return rows.map((r) => ({
    id: r.id,
    number: r.number,
    date: r.date.toISOString().slice(0, 10),
    dueDate: r.dueDate ? r.dueDate.toISOString().slice(0, 10) : null,
    debt: r.debtAmount,
  }));
}

export type SupplierDue = { supplierId: string; name: string; amount: string; dueDate: string; overdue: boolean };

// Кому платить к дате today (включительно): неоплаченные остатки приходов со сроком не позже today. overdue — срок уже прошёл.
// Самые ранние сроки сверху. Используется страницей поставщиков и утренней сводкой.
export async function suppliersDueOn(tx: TenantTx, storeId: string, today: string): Promise<SupplierDue[]> {
  const out: SupplierDue[] = [];
  for (const s of await supplierBalances(tx, storeId)) {
    if (!s.debt.minus(s.paid).gt(ZERO)) continue;
    const open = allocatePayments(await debtPurchases(tx, storeId, s.supplierId), s.paid).filter((p) => p.dueDate !== null && p.dueDate <= today);
    if (open.length === 0) continue;
    const amount = open.reduce((acc, p) => acc.plus(p.remaining), ZERO);
    const earliest = open.map((p) => p.dueDate!).sort()[0];
    out.push({ supplierId: s.supplierId, name: s.name, amount: amount.toFixed(2), dueDate: earliest, overdue: earliest < today });
  }
  return out.sort((a, b) => (a.dueDate === b.dueDate ? a.name.localeCompare(b.name) : a.dueDate < b.dueDate ? -1 : 1));
}
