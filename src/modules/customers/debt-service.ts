import { Prisma } from "@/generated/prisma/client";
import { AppError } from "@/lib/errors";
import { assertCan } from "@/lib/permissions";
import { withTenant, type TenantTx } from "@/lib/tenant-context";
import type { CurrentUser } from "@/modules/auth/service";
import { recordAudit } from "@/modules/audit/service";
import { requireOpenShift } from "@/modules/shifts/service";
import { assertTenantFeature } from "@/modules/tenants/service";
import { listDebtorsSchema, payDebtSchema } from "./debt-schema";
import { customerIdSchema } from "./schema";

// Насия — долг клиента (H1, D91). Покупка в долг — способ оплаты DEBT в чеке (нужен клиент и право sales.debt).
// Остаток хранится в customers.debt_balance и меняется только вместе со строкой customer_debt_ledger в одной транзакции;
// CHECK в БД не даёт ему уйти в минус. Лимита долга нет (решение владельца).

const ZERO = new Prisma.Decimal(0);

type DebtType = "SALE" | "PAYMENT" | "REFUND";

// Блокирует клиента до конца транзакции и возвращает остаток долга: операции одного клиента идут по очереди.
export async function lockDebt(tx: TenantTx, customerId: string): Promise<Prisma.Decimal> {
  const rows = await tx.$queryRaw<{ debt_balance: Prisma.Decimal }[]>`SELECT debt_balance FROM customers WHERE id = ${customerId}::uuid FOR UPDATE`;
  if (rows.length === 0) throw new AppError("NOT_FOUND", "Customer not found");
  return new Prisma.Decimal(rows[0].debt_balance);
}

// Строка журнала и новый остаток. amount со знаком: + долг вырос, - уменьшился.
async function post(
  tx: TenantTx,
  e: { tenantId: string; customerId: string; type: DebtType; amount: Prisma.Decimal; saleId?: string; refundId?: string; debtPaymentId?: string; createdBy: string },
): Promise<void> {
  if (e.amount.isZero()) return;
  await tx.customerDebtLedger.create({
    data: { tenantId: e.tenantId, customerId: e.customerId, type: e.type, amount: e.amount, saleId: e.saleId, refundId: e.refundId, debtPaymentId: e.debtPaymentId, createdBy: e.createdBy },
  });
  await tx.customer.update({ where: { id: e.customerId }, data: { debtBalance: { increment: e.amount } } });
}

// Покупка в долг: вызывается в транзакции создания чека после записи оплат. Возвращает остаток долга после чека.
export async function applySaleDebt(
  tx: TenantTx,
  a: { actor: CurrentUser; saleId: string; customerId: string; amount: Prisma.Decimal },
): Promise<Prisma.Decimal> {
  const before = await lockDebt(tx, a.customerId);
  await post(tx, { tenantId: a.actor.tenantId, customerId: a.customerId, type: "SALE", amount: a.amount, saleId: a.saleId, createdBy: a.actor.id });
  return before.plus(a.amount);
}

// Возврат товара из чека в долг: сначала уменьшает долг клиента (D91). Вызывающий уже посчитал сумму через debtBackFor.
export async function applyRefundDebt(
  tx: TenantTx,
  a: { actor: CurrentUser; refundId: string; customerId: string; amount: Prisma.Decimal },
): Promise<void> {
  await post(tx, { tenantId: a.actor.tenantId, customerId: a.customerId, type: "REFUND", amount: a.amount.negated(), refundId: a.refundId, createdBy: a.actor.id });
}

// Сколько долга снять при возврате: не больше суммы возврата (за вычетом монет), не больше долговой части чека,
// ещё не возвращённой в долг, и не больше текущего долга клиента (если долг уже погашен — возврат деньгами).
export function debtBackFor(r: { refundLeft: Prisma.Decimal; saleDebtLeft: Prisma.Decimal; balance: Prisma.Decimal }): Prisma.Decimal {
  const v = Prisma.Decimal.min(r.refundLeft, r.saleDebtLeft, r.balance);
  return v.gt(ZERO) ? v : ZERO;
}

// Остаток долга клиента для чека (ответ на создание и повтор чека в долг).
export async function debtBalanceOf(tx: TenantTx, customerId: string): Promise<Prisma.Decimal> {
  const c = await tx.customer.findUnique({ where: { id: customerId }, select: { debtBalance: true } });
  return c?.debtBalance ?? ZERO;
}

type PaymentRow = { id: string; customerId: string; shiftId: string; clientUuid: string; method: string; amount: Prisma.Decimal; createdBy: string; createdAt: Date };

const toPaymentDto = (p: PaymentRow, balance: Prisma.Decimal) => ({
  id: p.id,
  customerId: p.customerId,
  shiftId: p.shiftId,
  clientUuid: p.clientUuid,
  method: p.method as "CASH" | "CARD",
  amount: p.amount.toFixed(2),
  createdAt: p.createdAt.toISOString(),
  balance: balance.toFixed(2),
});

const isUniqueViolation = (e: unknown) =>
  typeof e === "object" && e !== null && (e as { code?: string }).code === "P2002";

// Повтор того же погашения возвращает его; чужой client_uuid или другой клиент — конфликт.
async function replayOf(tx: TenantTx, actor: CurrentUser, customerId: string, clientUuid: string) {
  const row = await tx.debtPayment.findUnique({ where: { tenantId_clientUuid: { tenantId: actor.tenantId, clientUuid } } });
  if (!row) return null;
  if (row.createdBy !== actor.id || row.customerId !== customerId) throw new AppError("CONFLICT", "clientUuid already used");
  return { payment: toPaymentDto(row, await debtBalanceOf(tx, customerId)), created: false };
}

// Погашение долга на кассе: любой, кто продаёт (sales.create), в своей открытой смене. Наличные войдут в ожидаемую сумму
// при закрытии смены. Больше остатка долга принять нельзя (переплату программа не хранит).
export async function payDebt(actor: CurrentUser, rawCustomerId: unknown, raw: unknown) {
  assertCan(actor, "sales.create");
  assertCan(actor, "customers.use");
  if (!actor.storeId) throw new AppError("VALIDATION_ERROR", "User has no store");
  const storeId = actor.storeId;
  const customerId = customerIdSchema.parse(rawCustomerId);
  const input = payDebtSchema.parse(raw);
  const amount = new Prisma.Decimal(input.amount);
  if (amount.lte(ZERO)) throw new AppError("VALIDATION_ERROR", "Payment amount must be positive");

  try {
    return await withTenant(actor.tenantId, async (tx) => {
      await assertTenantFeature(tx, actor.tenantId, "customers");
      const replay = await replayOf(tx, actor, customerId, input.clientUuid);
      if (replay) return replay;

      // FOR SHARE: закрытие смены дождётся погашения и учтёт наличные в ожидаемой сумме.
      await tx.$executeRaw`SELECT id FROM shifts WHERE id = ${input.shiftId}::uuid FOR SHARE`;
      await requireOpenShift(tx, actor, input.shiftId);

      const balance = await lockDebt(tx, customerId);
      if (amount.gt(balance)) {
        throw new AppError("VALIDATION_ERROR", "Payment exceeds the debt", { reason: "DEBT_OVERPAY", balance: balance.toFixed(2) });
      }
      const payment = await tx.debtPayment.create({
        data: { tenantId: actor.tenantId, storeId, shiftId: input.shiftId, customerId, clientUuid: input.clientUuid, method: input.method, amount, createdBy: actor.id },
      });
      await post(tx, { tenantId: actor.tenantId, customerId, type: "PAYMENT", amount: amount.negated(), debtPaymentId: payment.id, createdBy: actor.id });
      const after = balance.minus(amount);
      await recordAudit(tx, actor, {
        action: "debt.payment",
        entity: "customer",
        entityId: customerId,
        details: { amount: amount.toFixed(2), method: input.method, balance: after.toFixed(2) },
      });
      return { payment: toPaymentDto(payment, after), created: true };
    });
  } catch (e) {
    // Две одновременные отправки одного погашения: вторая получает уже созданное.
    if (isUniqueViolation(e)) {
      const replay = await withTenant(actor.tenantId, (tx) => replayOf(tx, actor, customerId, input.clientUuid));
      if (replay) return replay;
    }
    throw e;
  }
}

const HISTORY_LIMIT = 100;

// История долга клиента для кабинета: покупки в долг, погашения и возвраты, новые сверху (не больше 100 строк).
export async function getCustomerDebt(actor: CurrentUser, rawCustomerId: unknown) {
  assertCan(actor, "customers.edit");
  const customerId = customerIdSchema.parse(rawCustomerId);
  return withTenant(actor.tenantId, async (tx) => {
    await assertTenantFeature(tx, actor.tenantId, "customers");
    const customer = await tx.customer.findUnique({ where: { id: customerId }, select: { id: true, debtBalance: true } });
    if (!customer) throw new AppError("NOT_FOUND", "Customer not found");
    const rows = await tx.customerDebtLedger.findMany({
      where: { customerId },
      orderBy: { createdAt: "desc" },
      take: HISTORY_LIMIT,
      select: {
        id: true,
        type: true,
        amount: true,
        createdAt: true,
        sale: { select: { id: true, number: true } },
        refund: { select: { id: true, number: true } },
        debtPayment: { select: { method: true } },
      },
    });
    return {
      customerId,
      balance: customer.debtBalance.toFixed(2),
      items: rows.map((r) => ({
        id: r.id,
        type: r.type as DebtType,
        amount: r.amount.toFixed(2),
        createdAt: r.createdAt.toISOString(),
        sale: r.sale,
        refund: r.refund,
        method: (r.debtPayment?.method ?? null) as "CASH" | "CARD" | null,
      })),
    };
  });
}

// Должники магазина: клиенты с долгом, крупные сверху; итог — общий долг всех клиентов.
export async function listDebtors(actor: CurrentUser, raw: unknown) {
  assertCan(actor, "customers.edit");
  const { page, limit } = listDebtorsSchema.parse(raw);
  return withTenant(actor.tenantId, async (tx) => {
    await assertTenantFeature(tx, actor.tenantId, "customers");
    const where = { debtBalance: { gt: ZERO } };
    const [count, sum, rows] = await Promise.all([
      tx.customer.count({ where }),
      tx.customer.aggregate({ where, _sum: { debtBalance: true } }),
      tx.customer.findMany({
        where,
        orderBy: [{ debtBalance: "desc" }, { name: "asc" }],
        skip: (page - 1) * limit,
        take: limit,
        select: { id: true, name: true, phone: true, debtBalance: true },
      }),
    ]);
    // Дата последней покупки в долг — чтобы видеть, кто давно не возвращает.
    const last = await tx.customerDebtLedger.groupBy({
      by: ["customerId"],
      where: { customerId: { in: rows.map((r) => r.id) }, type: "SALE" },
      _max: { createdAt: true },
    });
    const lastAt = new Map(last.map((l) => [l.customerId, l._max.createdAt]));
    return {
      total: count,
      page,
      limit,
      totalDebt: (sum._sum.debtBalance ?? ZERO).toFixed(2),
      items: rows.map((r) => ({
        id: r.id,
        name: r.name,
        phone: r.phone,
        debt: r.debtBalance.toFixed(2),
        lastDebtAt: lastAt.get(r.id)?.toISOString() ?? null,
      })),
    };
  });
}
