import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { AppError } from "@/lib/errors";
import { assertCan } from "@/lib/permissions";
import { withTenant, type TenantTx } from "@/lib/tenant-context";
import type { CurrentUser } from "@/modules/auth/service";
import { recordAudit } from "@/modules/audit/service";
import { moneySchema } from "@/modules/catalog/schema";
import { requireOpenShift } from "@/modules/shifts/service";
import { allocatePayments, debtPurchases, supplierBalances, suppliersDueOn } from "./supplier-debt";

// Долг перед поставщиками (H4, D95): видят и платят владелец и администратор (suppliers.pay). Оплата из кассы уменьшает
// наличные открытой смены того, кто платит (учитывается при закрытии смены); не из кассы — касса не меняется.
// Больше долга заплатить нельзя; повтор с тем же clientUuid не создаёт вторую оплату.

const ZERO = new Prisma.Decimal(0);
const todayInTashkent = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tashkent" }).format(new Date());

export const paySupplierSchema = z
  .object({
    clientUuid: z.uuid(),
    amount: moneySchema,
    source: z.enum(["CASH_REGISTER", "OUTSIDE"]),
    shiftId: z.uuid().nullish(),
    note: z.string().trim().max(200).nullish(),
  })
  .refine((v) => v.source !== "CASH_REGISTER" || !!v.shiftId, { message: "Cash register payment needs a shift", path: ["shiftId"] });

const supplierIdSchema = z.uuid();

function requireStore(actor: CurrentUser): string {
  if (!actor.storeId) throw new AppError("VALIDATION_ERROR", "User has no store");
  return actor.storeId;
}

const isUniqueViolation = (e: unknown) =>
  typeof e === "object" && e !== null && (e as { code?: string }).code === "P2002";

// Поставщики магазина с долгом: остаток, сколько уже к оплате по сроку (с просрочкой) и ближайший срок.
export async function listSupplierDebts(actor: CurrentUser) {
  assertCan(actor, "suppliers.pay");
  const storeId = requireStore(actor);
  const today = todayInTashkent();
  return withTenant(actor.tenantId, async (tx) => {
    const due = new Map((await suppliersDueOn(tx, storeId, today)).map((d) => [d.supplierId, d]));
    const items = [];
    let total = ZERO;
    for (const s of await supplierBalances(tx, storeId)) {
      const balance = s.debt.minus(s.paid);
      if (!balance.gt(ZERO)) continue;
      total = total.plus(balance);
      const open = allocatePayments(await debtPurchases(tx, storeId, s.supplierId), s.paid);
      const next = open.map((p) => p.dueDate).filter((d): d is string => !!d).sort()[0] ?? null;
      const d = due.get(s.supplierId);
      items.push({ supplierId: s.supplierId, name: s.name, balance: balance.toFixed(2), dueNow: d?.amount ?? "0.00", overdue: d?.overdue ?? false, nextDueDate: next });
    }
    items.sort((a, b) => (a.overdue !== b.overdue ? (a.overdue ? -1 : 1) : new Prisma.Decimal(b.balance).comparedTo(new Prisma.Decimal(a.balance))));
    return { today, totalDebt: total.toFixed(2), items };
  });
}

// Долг одному поставщику: неоплаченные приходы (с остатком и сроком) и история оплат.
export async function getSupplierDebt(actor: CurrentUser, rawSupplierId: unknown) {
  assertCan(actor, "suppliers.pay");
  const storeId = requireStore(actor);
  const supplierId = supplierIdSchema.parse(rawSupplierId);
  const today = todayInTashkent();
  return withTenant(actor.tenantId, async (tx) => {
    const supplier = await tx.supplier.findUnique({ where: { id: supplierId }, select: { id: true, name: true, phone: true } });
    if (!supplier) throw new AppError("NOT_FOUND", "Supplier not found");
    const purchases = await debtPurchases(tx, storeId, supplierId);
    const payments = await tx.supplierPayment.findMany({ where: { storeId, supplierId }, orderBy: { createdAt: "desc" }, take: 100 });
    const allPaid = (await tx.supplierPayment.aggregate({ where: { storeId, supplierId }, _sum: { amount: true } }))._sum.amount ?? ZERO;
    const debt = purchases.reduce((acc, p) => acc.plus(p.debt), ZERO);
    const users = await tx.user.findMany({ where: { id: { in: [...new Set(payments.map((p) => p.createdBy))] } }, select: { id: true, fullName: true } });
    const names = new Map(users.map((u) => [u.id, u.fullName]));
    return {
      supplier,
      today,
      balance: debt.minus(allPaid).toFixed(2),
      purchases: allocatePayments(purchases, allPaid).map((p) => ({
        purchaseId: p.id,
        number: p.number,
        date: p.date,
        dueDate: p.dueDate,
        debt: p.debt.toFixed(2),
        remaining: p.remaining.toFixed(2),
        overdue: p.dueDate !== null && p.dueDate < today,
      })),
      payments: payments.map((p) => ({
        id: p.id,
        amount: p.amount.toFixed(2),
        source: p.source as "CASH_REGISTER" | "OUTSIDE",
        note: p.note,
        createdAt: p.createdAt.toISOString(),
        createdBy: names.get(p.createdBy) ?? "",
      })),
    };
  });
}

async function replay(tx: TenantTx, actor: CurrentUser, supplierId: string, clientUuid: string) {
  const row = await tx.supplierPayment.findUnique({ where: { tenantId_clientUuid: { tenantId: actor.tenantId, clientUuid } } });
  if (!row) return null;
  if (row.createdBy !== actor.id || row.supplierId !== supplierId) throw new AppError("CONFLICT", "clientUuid already used");
  return { payment: { id: row.id, amount: row.amount.toFixed(2), source: row.source, createdAt: row.createdAt.toISOString() }, created: false };
}

// Оплата поставщику. Из кассы — в своей открытой смене (FOR SHARE: закрытие смены дождётся и учтёт оплату).
export async function paySupplier(actor: CurrentUser, rawSupplierId: unknown, raw: unknown) {
  assertCan(actor, "suppliers.pay");
  const storeId = requireStore(actor);
  const supplierId = supplierIdSchema.parse(rawSupplierId);
  const input = paySupplierSchema.parse(raw);
  const amount = new Prisma.Decimal(input.amount);
  if (amount.lte(ZERO)) throw new AppError("VALIDATION_ERROR", "Payment amount must be positive");
  try {
    return await withTenant(actor.tenantId, async (tx) => {
      const again = await replay(tx, actor, supplierId, input.clientUuid);
      if (again) return again;
      // Блокировка поставщика: две оплаты одному поставщику идут по очереди и не переплачивают.
      const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM suppliers WHERE id = ${supplierId}::uuid FOR UPDATE`;
      if (locked.length === 0) throw new AppError("NOT_FOUND", "Supplier not found");
      if (input.source === "CASH_REGISTER") {
        await tx.$executeRaw`SELECT id FROM shifts WHERE id = ${input.shiftId!}::uuid FOR SHARE`;
        await requireOpenShift(tx, actor, input.shiftId!);
      }
      const balance = (await supplierBalances(tx, storeId)).find((s) => s.supplierId === supplierId);
      const owed = balance ? balance.debt.minus(balance.paid) : ZERO;
      if (amount.gt(owed)) throw new AppError("VALIDATION_ERROR", "Payment exceeds the debt", { reason: "SUPPLIER_OVERPAY", balance: owed.toFixed(2) });
      const row = await tx.supplierPayment.create({
        data: {
          tenantId: actor.tenantId,
          storeId,
          supplierId,
          clientUuid: input.clientUuid,
          amount,
          source: input.source,
          shiftId: input.source === "CASH_REGISTER" ? input.shiftId! : null,
          note: input.note?.trim() || null,
          createdBy: actor.id,
        },
      });
      const after = owed.minus(amount);
      await recordAudit(tx, actor, {
        action: "supplier.payment",
        entity: "supplier",
        entityId: supplierId,
        details: { amount: amount.toFixed(2), source: input.source, balance: after.toFixed(2) },
      });
      return { payment: { id: row.id, amount: row.amount.toFixed(2), source: row.source, createdAt: row.createdAt.toISOString(), balance: after.toFixed(2) }, created: true };
    });
  } catch (e) {
    if (isUniqueViolation(e)) {
      const again = await withTenant(actor.tenantId, (tx) => replay(tx, actor, supplierId, input.clientUuid));
      if (again) return again;
    }
    throw e;
  }
}
