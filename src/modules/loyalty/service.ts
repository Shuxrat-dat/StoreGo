import { Prisma } from "@/generated/prisma/client";
import { AppError } from "@/lib/errors";
import { assertCan } from "@/lib/permissions";
import { withTenant, type TenantTx } from "@/lib/tenant-context";
import type { CurrentUser } from "@/modules/auth/service";
import { customerIdSchema } from "@/modules/customers/schema";
import { assertTenantFeature } from "@/modules/tenants/service";
import { activeBoosters } from "./boosters";
import { accrualForLines, accrualReversalFor, maxRedeemCoins } from "./math";
import { adjustCoinsSchema, updateLoyaltySettingsSchema } from "./schema";

// Монеты клиентов (K2a, D69), тариф BUSINESS и выше. Монета = 1 сум, целые числа. Баланс — customers.coins_balance,
// меняется только вместе со строкой журнала coin_ledger в той же транзакции под блокировкой строки клиента.
// Пока владелец не настроил проценты, всё выключено (0): монеты не начисляются и не списываются.
type SettingsRow = { accrualPercent: Prisma.Decimal; maxRedeemPercent: Prisma.Decimal; welcomeCoins: number };
const ZERO_SETTINGS: SettingsRow = { accrualPercent: new Prisma.Decimal(0), maxRedeemPercent: new Prisma.Decimal(0), welcomeCoins: 0 };

const toSettingsDto = (s: SettingsRow) => ({
  accrualPercent: s.accrualPercent.toFixed(2),
  maxRedeemPercent: s.maxRedeemPercent.toFixed(2),
  welcomeCoins: s.welcomeCoins,
});
export type LoyaltySettingsDto = ReturnType<typeof toSettingsDto>;

async function readSettings(tx: TenantTx, tenantId: string): Promise<SettingsRow> {
  const row = await tx.loyaltySettings.findUnique({ where: { tenantId } });
  return row ?? ZERO_SETTINGS;
}

// Настройки видят все, кто работает с клиентами (кассиру нужен лимит списания); менять может только владелец.
export async function getLoyaltySettings(actor: CurrentUser) {
  assertCan(actor, "customers.use");
  return withTenant(actor.tenantId, async (tx) => {
    await assertTenantFeature(tx, actor.tenantId, "customers");
    return toSettingsDto(await readSettings(tx, actor.tenantId));
  });
}

export async function updateLoyaltySettings(actor: CurrentUser, raw: unknown) {
  if (actor.role !== "OWNER") throw new AppError("FORBIDDEN", "Forbidden");
  const input = updateLoyaltySettingsSchema.parse(raw);
  return withTenant(actor.tenantId, async (tx) => {
    await assertTenantFeature(tx, actor.tenantId, "customers");
    const data = { accrualPercent: input.accrualPercent, maxRedeemPercent: input.maxRedeemPercent, welcomeCoins: input.welcomeCoins };
    const row = await tx.loyaltySettings.upsert({ where: { tenantId: actor.tenantId }, create: { tenantId: actor.tenantId, ...data }, update: data });
    return toSettingsDto(row);
  });
}

// Блокирует клиента до конца транзакции и возвращает баланс: два чека одного клиента идут по очереди и не тратят монеты дважды.
async function lockCustomer(tx: TenantTx, customerId: string): Promise<number> {
  const rows = await tx.$queryRaw<{ coins_balance: number }[]>`SELECT coins_balance FROM customers WHERE id = ${customerId}::uuid FOR UPDATE`;
  if (rows.length === 0) throw new AppError("NOT_FOUND", "Customer not found");
  return rows[0].coins_balance;
}

type LedgerType = "ACCRUAL" | "REDEEM" | "WELCOME" | "REFUND_RETURN" | "REFUND_REVERSAL" | "ADJUST";

// Строка журнала и новый баланс. Возвращает баланс после записи (БД не даст ему уйти в минус).
async function post(
  tx: TenantTx,
  e: { tenantId: string; customerId: string; type: LedgerType; amount: number; saleId?: string; refundId?: string; note?: string; createdBy?: string },
  balanceBefore: number,
): Promise<number> {
  if (e.amount === 0) return balanceBefore;
  await tx.coinLedger.create({
    data: { tenantId: e.tenantId, customerId: e.customerId, type: e.type, amount: e.amount, saleId: e.saleId, refundId: e.refundId, note: e.note, createdBy: e.createdBy },
  });
  await tx.customer.update({ where: { id: e.customerId }, data: { coinsBalance: { increment: e.amount } } });
  return balanceBefore + e.amount;
}

export type SaleLoyalty = { redeemed: number; accrued: number; welcome: number; balance: number };

// Монеты по чеку, вызывается внутри транзакции создания чека после записи самого чека.
// coinsPaid — часть чека, оплаченная монетами. Начисление считается с суммы, оплаченной деньгами.
export async function applySaleLoyalty(
  tx: TenantTx,
  a: { actor: CurrentUser; saleId: string; customerId: string; total: Prisma.Decimal; coinsPaid: number; debtPaid?: number; lines: { productId: string; lineTotal: Prisma.Decimal }[] },
): Promise<SaleLoyalty> {
  const { actor, saleId, customerId, coinsPaid } = a;
  const total = a.total.toNumber();
  let balance = await lockCustomer(tx, customerId);
  const settings = await readSettings(tx, actor.tenantId);
  const base = { tenantId: actor.tenantId, customerId, saleId, createdBy: actor.id };

  if (coinsPaid > 0) {
    const max = maxRedeemCoins(total, settings.maxRedeemPercent.toFixed(2));
    if (coinsPaid > max) throw new AppError("VALIDATION_ERROR", "Coins exceed the allowed share of the sale", { reason: "COINS_LIMIT", max });
    if (coinsPaid > balance) throw new AppError("VALIDATION_ERROR", "Not enough coins", { reason: "COINS_BALANCE", balance });
    balance = await post(tx, { ...base, type: "REDEEM", amount: -coinsPaid }, balance);
  }

  // Монеты начисляются только на деньги, полученные сразу: часть чека в долг (H1) не в счёт (D91).
  const moneyPaid = total - coinsPaid - (a.debtPaid ?? 0);
  // Ускорители (K2b): у строк с товарами-ускорителями процент умножается на множитель. Без ускорителей расчёт прежний.
  const boosters = await activeBoosters(tx, [...new Set(a.lines.map((l) => l.productId))]);
  const accrued = accrualForLines({
    lines: a.lines.map((l) => ({ lineTotal: l.lineTotal.toNumber(), multiplierTenths: boosters.get(l.productId)?.multiplierTenths ?? 10 })),
    moneyPaid,
    accrualPercent: settings.accrualPercent.toFixed(2),
  });
  // В истории монет видно, какие ускорители сработали, например «×2 Молочная неделя».
  const used = [...new Map(a.lines.flatMap((l) => (boosters.has(l.productId) ? [[boosters.get(l.productId)!.title, boosters.get(l.productId)!.multiplierTenths] as const] : []))).entries()];
  const note = accrued > 0 && used.length > 0 ? used.map(([title, tenths]) => `×${tenths / 10} ${title}`).join(", ").slice(0, 200) : undefined;
  balance = await post(tx, { ...base, type: "ACCRUAL", amount: accrued, note }, balance);

  // Приветственные: один раз, при первой покупке клиента с оплатой деньгами (не при заведении в базу).
  let welcome = 0;
  if (settings.welcomeCoins > 0 && moneyPaid > 0) {
    const [earlierSales, earlierWelcome] = await Promise.all([
      tx.sale.count({ where: { customerId, id: { not: saleId } } }),
      tx.coinLedger.count({ where: { customerId, type: "WELCOME" } }),
    ]);
    if (earlierSales === 0 && earlierWelcome === 0) {
      welcome = settings.welcomeCoins;
      balance = await post(tx, { ...base, type: "WELCOME", amount: welcome }, balance);
    }
  }
  return { redeemed: coinsPaid, accrued, welcome, balance };
}

// Монеты чека для ответа и повтора: что списано, начислено и текущий баланс клиента.
export async function loyaltyOfSale(tx: TenantTx, saleId: string, customerId: string): Promise<SaleLoyalty> {
  const rows = await tx.coinLedger.groupBy({ by: ["type"], where: { saleId }, _sum: { amount: true } });
  const sum = (type: LedgerType) => rows.find((r) => r.type === type)?._sum.amount ?? 0;
  const customer = await tx.customer.findUnique({ where: { id: customerId }, select: { coinsBalance: true } });
  return { redeemed: -sum("REDEEM"), accrued: sum("ACCRUAL"), welcome: sum("WELCOME"), balance: customer?.coinsBalance ?? 0 };
}

// Монеты при возврате, вызывается внутри транзакции возврата. coinsBack — потраченные монеты, возвращаемые клиенту (долю считает
// createRefund). Начисленные за чек монеты снимаются соразмерно возврату: не больше, чем есть на балансе (в минус не уходим).
// Сначала возвращаются потраченные монеты, потом снимается начисление: баланс считается уже с ними. Приветственные не снимаются.
export async function applyRefundLoyalty(
  tx: TenantTx,
  a: { actor: CurrentUser; refundId: string; saleId: string; customerId: string; saleTotal: Prisma.Decimal; alreadyRefundedTotal: Prisma.Decimal; refundTotal: Prisma.Decimal; coinsBack: number },
): Promise<{ returned: number; reversed: number; balance: number }> {
  const { actor, customerId, saleId } = a;
  let balance = await lockCustomer(tx, customerId);
  const base = { tenantId: actor.tenantId, customerId, saleId, refundId: a.refundId, createdBy: actor.id };
  balance = await post(tx, { ...base, type: "REFUND_RETURN", amount: a.coinsBack }, balance);

  const rows = await tx.coinLedger.groupBy({ by: ["type"], where: { saleId, type: { in: ["ACCRUAL", "REFUND_REVERSAL"] } }, _sum: { amount: true } });
  const accrued = rows.find((r) => r.type === "ACCRUAL")?._sum.amount ?? 0;
  const alreadyReversed = -(rows.find((r) => r.type === "REFUND_REVERSAL")?._sum.amount ?? 0);
  const wanted = accrualReversalFor({
    saleTotal: a.saleTotal.toNumber(),
    alreadyRefundedTotal: a.alreadyRefundedTotal.toNumber(),
    refundTotal: a.refundTotal.toNumber(),
    accrued,
    alreadyReversed,
  });
  const reversed = Math.min(wanted, balance);
  balance = await post(tx, { ...base, type: "REFUND_REVERSAL", amount: -reversed }, balance);
  return { returned: a.coinsBack, reversed, balance };
}

// Ручная корректировка монет (только владелец): + добавить, - убрать; причина обязательна, баланс не уходит в минус.
export async function adjustCoins(actor: CurrentUser, rawCustomerId: unknown, raw: unknown) {
  if (actor.role !== "OWNER") throw new AppError("FORBIDDEN", "Forbidden");
  const customerId = customerIdSchema.parse(rawCustomerId);
  const input = adjustCoinsSchema.parse(raw);
  return withTenant(actor.tenantId, async (tx) => {
    await assertTenantFeature(tx, actor.tenantId, "customers");
    const before = await lockCustomer(tx, customerId);
    if (before + input.amount < 0) throw new AppError("VALIDATION_ERROR", "Not enough coins", { reason: "COINS_BALANCE", balance: before });
    const balance = await post(tx, { tenantId: actor.tenantId, customerId, type: "ADJUST", amount: input.amount, note: input.note, createdBy: actor.id }, before);
    return { customerId, balance };
  });
}
