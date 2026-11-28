import { Prisma } from "@/generated/prisma/client";
import type { TenantTx } from "@/lib/tenant-context";

// Все функции вызываются внутри withTenant (RLS по app.tenant_id).

export const shiftSelect = {
  id: true,
  registerId: true,
  userId: true,
  openedAt: true,
  closedAt: true,
  openingCash: true,
  expectedCash: true,
  countedCash: true,
  register: { select: { name: true } },
} as const;

export const findShift = (tx: TenantTx, id: string) =>
  tx.shift.findUnique({ where: { id }, select: shiftSelect });

export const findOpenShiftOfUser = (tx: TenantTx, userId: string) =>
  tx.shift.findFirst({ where: { userId, closedAt: null }, select: shiftSelect });

// Касса ищется только в магазине пользователя.
export const findRegister = (tx: TenantTx, id: string, storeId: string) =>
  tx.register.findFirst({ where: { id, storeId } });

export const listRegisters = (tx: TenantTx, storeId: string) =>
  tx.register.findMany({ where: { storeId }, orderBy: { name: "asc" } });

// Открытые смены магазина с именем кассира: чтобы показать, какая касса занята и кем.
export const openShiftsOfStore = (tx: TenantTx, storeId: string) =>
  tx.shift.findMany({
    where: { closedAt: null, register: { storeId } },
    select: { registerId: true, userId: true, openedAt: true, user: { select: { fullName: true } } },
  });

// Наличные продажи смены: сумма платежей CASH по чекам смены.
export async function cashSalesTotal(tx: TenantTx, shiftId: string): Promise<Prisma.Decimal> {
  const agg = await tx.payment.aggregate({ where: { method: "CASH", sale: { shiftId } }, _sum: { amount: true } });
  return agg._sum.amount ?? new Prisma.Decimal(0);
}

// Наличные погашения долга клиентов в этой смене (насия, H1): увеличивают ожидаемую сумму.
export async function cashDebtPaymentsTotal(tx: TenantTx, shiftId: string): Promise<Prisma.Decimal> {
  const agg = await tx.debtPayment.aggregate({ where: { method: "CASH", shiftId }, _sum: { amount: true } });
  return agg._sum.amount ?? new Prisma.Decimal(0);
}

// Оплаты поставщикам из кассы в этой смене (H4): уменьшают ожидаемую сумму.
export async function cashSupplierPaymentsTotal(tx: TenantTx, shiftId: string): Promise<Prisma.Decimal> {
  const agg = await tx.supplierPayment.aggregate({ where: { source: "CASH_REGISTER", shiftId }, _sum: { amount: true } });
  return agg._sum.amount ?? new Prisma.Decimal(0);
}

// Наличные возвраты, оформленные в этой смене: уменьшают ожидаемую сумму (возврат на карту кассу не меняет).
export async function cashRefundsTotal(tx: TenantTx, shiftId: string): Promise<Prisma.Decimal> {
  const agg = await tx.refundPayment.aggregate({ where: { method: "CASH", refund: { shiftId } }, _sum: { amount: true } });
  return agg._sum.amount ?? new Prisma.Decimal(0);
}
