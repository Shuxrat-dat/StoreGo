import { Prisma } from "@/generated/prisma/client";
import { AppError } from "@/lib/errors";
import { assertCan, can } from "@/lib/permissions";
import { withTenant, type TenantTx } from "@/lib/tenant-context";
import type { CurrentUser } from "@/modules/auth/service";
import { recordAudit } from "@/modules/audit/service";
import { isQuantityAllowed } from "@/modules/catalog/schema";
import { applyRefundDebt, debtBackFor, lockDebt } from "@/modules/customers/debt-service";
import { applyMovement, lockNumbering } from "@/modules/inventory/queries";
import { coinsBackFor } from "@/modules/loyalty/math";
import { applyRefundLoyalty } from "@/modules/loyalty/service";
import { tryEnqueueEvent, type EventPayload } from "@/modules/notifications/events";
import { requireOpenShift } from "@/modules/shifts/service";
import { createRefundSchema, refundPermissionSchema, saleIdSchema } from "./refund-schema";
import { lineTotal, unitCostOf } from "./service";

const ZERO = new Prisma.Decimal(0);

const ONE = new Prisma.Decimal(1);

const refundInclude = {
  items: { include: { product: { select: { name: true, unit: { select: { code: true } } } }, saleItem: { select: { packageName: true } } } },
  payments: true,
} as const;

// Строка чека — упаковка (F1b): возвращается только целыми упаковками. Название остаётся, даже если упаковку удалили.
const isPackageLine = (i: { packageName: string | null; unitQty: Prisma.Decimal }) => i.packageName !== null || !i.unitQty.equals(ONE);

type RefundRow = Prisma.RefundGetPayload<{ include: typeof refundInclude }>;

// Документ возврата без себестоимости. CARD помечен manual: возврат на карту выполняется на терминале, система его не проводит.
function toRefundDto(row: RefundRow) {
  return {
    id: row.id,
    number: row.number,
    saleId: row.saleId,
    shiftId: row.shiftId,
    clientUuid: row.clientUuid,
    createdAt: row.createdAt.toISOString(),
    total: row.total.toFixed(2),
    reason: row.reason,
    fiscalStatus: row.fiscalStatus,
    items: row.items.map((i) => ({
      saleItemId: i.saleItemId,
      productId: i.productId,
      name: i.product.name,
      unitCode: i.product.unit.code,
      packageName: i.saleItem.packageName,
      unitQty: i.unitQty.toFixed(3),
      qty: i.qty.toFixed(3),
      unitPrice: i.unitPrice.toFixed(2),
      lineTotal: i.lineTotal.toFixed(2),
    })),
    payments: row.payments.map((p) => ({ method: p.method, amount: p.amount.toFixed(2), manual: p.method === "CARD" })),
  };
}

export type RefundDto = ReturnType<typeof toRefundDto>;

const isUniqueViolation = (e: unknown) =>
  typeof e === "object" && e !== null && (e as { code?: string }).code === "P2002";

const findByClientUuid = (tx: TenantTx, tenantId: string, clientUuid: string) =>
  tx.refund.findUnique({ where: { tenantId_clientUuid: { tenantId, clientUuid } }, include: refundInclude });

// Повтор чужого client_uuid не показывает чужой документ; тот же client_uuid для другого чека — конфликт.
function existingResult(actor: CurrentUser, saleId: string, row: RefundRow) {
  if (row.createdBy !== actor.id || row.saleId !== saleId) throw new AppError("CONFLICT", "clientUuid already used");
  // loyalty при повторе не отдаётся: монеты по этому возврату уже учтены при первом запросе.
  return { refund: toRefundDto(row), created: false, loyalty: undefined };
}

// Возврат по чеку. Одна транзакция под блокировкой чека: проверка остатка к возврату, документ, оплаты,
// движения склада RETURN. Параллельные возвраты по одному чеку идут по очереди; в БД есть вторая защита (триггер).
export async function createRefund(actor: CurrentUser, rawSaleId: string, raw: unknown) {
  const saleId = saleIdSchema.parse(rawSaleId);
  const input = createRefundSchema.parse(raw);
  if (!actor.storeId) throw new AppError("VALIDATION_ERROR", "User has no store");
  const storeId = actor.storeId;
  // Уведомление о возврате ставится в очередь только после успешного завершения транзакции.
  const pending: EventPayload[] = [];

  try {
    const result = await withTenant(actor.tenantId, async (tx) => {
      // Кассиру возвраты разрешает владелец (отдельное разрешение); владелец и администратор — всегда.
      const me = await tx.user.findUnique({ where: { id: actor.id }, select: { refundAllowed: true } });
      assertCan(actor, "sales.refund", { refundGranted: me?.refundAllowed === true });

      const replay = await findByClientUuid(tx, actor.tenantId, input.clientUuid);
      if (replay) return existingResult(actor, saleId, replay);

      // FOR SHARE: закрытие смены дождётся этого возврата и учтёт его в ожидаемой сумме.
      await tx.$executeRaw`SELECT id FROM shifts WHERE id = ${input.shiftId}::uuid FOR SHARE`;
      await requireOpenShift(tx, actor, input.shiftId);

      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`refund:${saleId}`}))`;
      const again = await findByClientUuid(tx, actor.tenantId, input.clientUuid);
      if (again) return existingResult(actor, saleId, again);

      const sale = await tx.sale.findUnique({
        where: { id: saleId },
        include: { items: { include: { product: { select: { unit: { select: { allowsFraction: true } } } } } }, payments: true },
      });
      if (!sale || sale.storeId !== storeId) throw new AppError("NOT_FOUND", "Sale not found");

      const doneItems = await tx.refundItem.groupBy({ by: ["saleItemId"], where: { refund: { saleId } }, _sum: { qty: true, lineTotal: true } });
      const donePayments = await tx.refundPayment.groupBy({ by: ["method"], where: { refund: { saleId } }, _sum: { amount: true } });
      const doneQty = new Map(doneItems.map((d) => [d.saleItemId, d._sum.qty ?? ZERO]));
      const doneAmount = new Map(doneItems.map((d) => [d.saleItemId, d._sum.lineTotal ?? ZERO]));
      const itemsById = new Map(sale.items.map((i) => [i.id, i]));

      const lines: { saleItemId: string; productId: string; unitQty: Prisma.Decimal; qty: Prisma.Decimal; unitPrice: Prisma.Decimal; costAtSale: Prisma.Decimal; lineTotal: Prisma.Decimal }[] = [];
      for (const it of input.items) {
        const item = itemsById.get(it.saleItemId);
        if (!item) throw new AppError("VALIDATION_ERROR", "Sale item does not belong to the sale");
        const qty = new Prisma.Decimal(it.qty);
        if (qty.lte(ZERO) || !isQuantityAllowed(isPackageLine(item) ? false : item.product.unit.allowsFraction, it.qty)) {
          throw new AppError("VALIDATION_ERROR", "Quantity is not allowed for the product unit");
        }
        const remainingQty = item.qty.minus(doneQty.get(item.id) ?? ZERO);
        if (qty.gt(remainingQty)) throw new AppError("VALIDATION_ERROR", "Refund quantity exceeds the sold quantity");
        // Возврат остатка позиции берёт остаток суммы: сумма всех возвратов позиции равна сумме позиции ровно, без потери копеек.
        const remainingAmount = item.lineTotal.minus(doneAmount.get(item.id) ?? ZERO);
        const amount = qty.equals(remainingQty) ? remainingAmount : Prisma.Decimal.min(lineTotal(qty, item.unitPrice), remainingAmount);
        lines.push({ saleItemId: item.id, productId: item.productId, unitQty: item.unitQty, qty, unitPrice: item.unitPrice, costAtSale: item.costAtSale, lineTotal: amount });
      }

      const total = lines.reduce((sum, l) => sum.plus(l.lineTotal), ZERO);
      if (total.lte(ZERO)) throw new AppError("VALIDATION_ERROR", "Refund total must be positive");

      const paid = new Map<string, Prisma.Decimal>();
      for (const p of sale.payments) paid.set(p.method, (paid.get(p.method) ?? ZERO).plus(p.amount));
      const refunded = new Map(donePayments.map((d) => [d.method as string, d._sum.amount ?? ZERO]));
      // Потраченные в чеке монеты возвращаются клиенту пропорционально возврату (K2a); остальное выплачивается деньгами.
      const coinsBack = new Prisma.Decimal(
        coinsBackFor({
          saleTotal: sale.total.toNumber(),
          alreadyRefundedTotal: [...doneAmount.values()].reduce((s, v) => s.plus(v), ZERO).toNumber(),
          refundTotal: total.toNumber(),
          coinsPaid: (paid.get("COINS") ?? ZERO).toNumber(),
          alreadyCoinsBack: (refunded.get("COINS") ?? ZERO).toNumber(),
        }),
      );
      // Чек в долг (H1, D91): возврат сначала уменьшает долг клиента — не больше долговой части чека и текущего долга.
      // Если клиент долг уже погасил, эта часть возвращается деньгами (наличными).
      const debtPaid = paid.get("DEBT") ?? ZERO;
      const debtLeft = debtPaid.minus(refunded.get("DEBT") ?? ZERO);
      const debtBack =
        sale.customerId && debtLeft.gt(ZERO)
          ? debtBackFor({ refundLeft: total.minus(coinsBack), saleDebtLeft: debtLeft, balance: await lockDebt(tx, sale.customerId) })
          : ZERO;
      // Возврат исходным способом оплаты: по каждому способу не больше, чем было оплачено и ещё не возвращено.
      // Погашенная часть долга чека выплачивается наличными: она добавляется к пределу наличных.
      let payTotal = ZERO;
      for (const p of input.payments) {
        const amount = new Prisma.Decimal(p.amount);
        if (amount.lte(ZERO)) throw new AppError("VALIDATION_ERROR", "Payment amount must be positive");
        let cap = (paid.get(p.method) ?? ZERO).minus(refunded.get(p.method) ?? ZERO);
        if (p.method === "CASH") cap = cap.plus(debtLeft).minus(debtBack);
        if (amount.gt(cap)) throw new AppError("VALIDATION_ERROR", "Refund exceeds the amount paid by this method");
        payTotal = payTotal.plus(amount);
      }
      if (!payTotal.equals(total.minus(coinsBack).minus(debtBack))) {
        throw new AppError("VALIDATION_ERROR", "Payments do not match the refund total", {
          reason: "PAYMENTS_MISMATCH",
          coinsBack: coinsBack.toNumber(),
          debtBack: debtBack.toNumber(),
        });
      }

      await lockNumbering(tx, actor.tenantId, "refund");
      const last = await tx.refund.aggregate({ _max: { number: true } });
      const refund = await tx.refund.create({
        data: {
          tenantId: actor.tenantId,
          storeId,
          saleId,
          shiftId: input.shiftId,
          clientUuid: input.clientUuid,
          number: (last._max.number ?? 0) + 1,
          total,
          reason: input.reason,
          createdBy: actor.id,
        },
      });
      await tx.refundItem.createMany({
        data: lines.map((l) => ({
          tenantId: actor.tenantId,
          refundId: refund.id,
          saleItemId: l.saleItemId,
          productId: l.productId,
          unitQty: l.unitQty,
          qty: l.qty,
          unitPrice: l.unitPrice,
          costAtSale: l.costAtSale,
          lineTotal: l.lineTotal,
        })),
      });
      await tx.refundPayment.createMany({
        data: [
          ...input.payments.map((p) => ({ tenantId: actor.tenantId, refundId: refund.id, method: p.method, amount: p.amount })),
          ...(coinsBack.gt(ZERO) ? [{ tenantId: actor.tenantId, refundId: refund.id, method: "COINS" as const, amount: coinsBack }] : []),
          ...(debtBack.gt(ZERO) ? [{ tenantId: actor.tenantId, refundId: refund.id, method: "DEBT" as const, amount: debtBack }] : []),
        ],
      });
      // Монеты клиента: вернуть потраченные и снять начисленные за этот чек соразмерно возврату.
      const loyalty = sale.customerId
        ? await applyRefundLoyalty(tx, {
            actor,
            refundId: refund.id,
            saleId,
            customerId: sale.customerId,
            saleTotal: sale.total,
            alreadyRefundedTotal: [...doneAmount.values()].reduce((s, v) => s.plus(v), ZERO),
            refundTotal: total,
            coinsBack: coinsBack.toNumber(),
          })
        : null;
      if (debtBack.gt(ZERO)) await applyRefundDebt(tx, { actor, refundId: refund.id, customerId: sale.customerId!, amount: debtBack });
      // Товар возвращается на склад по себестоимости исходной продажи; средняя себестоимость не пересчитывается.
      for (const l of lines) {
        await applyMovement(tx, {
          tenantId: actor.tenantId,
          storeId,
          productId: l.productId,
          type: "RETURN",
          // Упаковка возвращает на склад qty × unitQty базовых единиц по себестоимости единицы (F1b).
          qty: l.qty.mul(l.unitQty),
          unitCost: unitCostOf(l),
          refType: "refund",
          refId: refund.id,
          createdBy: actor.id,
        });
      }

      await recordAudit(tx, actor, {
        action: "refund.create",
        entity: "refund",
        entityId: refund.id,
        details: { number: refund.number, saleId, total: total.toFixed(2), reason: input.reason },
      });
      const row = await tx.refund.findUniqueOrThrow({ where: { id: refund.id }, include: refundInclude });
      pending.push({ event: "refund", number: refund.number, saleNumber: sale.number, total: total.toFixed(2), reason: input.reason, cashier: actor.fullName });
      return { refund: toRefundDto(row), created: true, loyalty };
    });
    if (result.created) for (const event of pending) await tryEnqueueEvent(actor.tenantId, storeId, event);
    return result;
  } catch (e) {
    // Две одновременные отправки одного client_uuid: вторая получает уже созданный документ.
    if (isUniqueViolation(e)) {
      const existing = await withTenant(actor.tenantId, (tx) => findByClientUuid(tx, actor.tenantId, input.clientUuid));
      if (existing) return existingResult(actor, saleId, existing);
    }
    throw e;
  }
}

// Возвраты по чеку и сколько ещё можно вернуть по каждой позиции. Доступ как у самого чека (кассир — своей смены).
export async function listRefunds(actor: CurrentUser, rawSaleId: string) {
  const saleId = saleIdSchema.parse(rawSaleId);
  const data = await withTenant(actor.tenantId, async (tx) => {
    const sale = await tx.sale.findUnique({
      where: { id: saleId },
      include: {
        shift: { select: { userId: true } },
        items: { include: { product: { select: { name: true, unit: { select: { code: true } } } } } },
        refunds: { orderBy: { number: "asc" }, include: refundInclude },
        customer: { select: { debtBalance: true } },
        payments: { select: { method: true } },
      },
    });
    return sale;
  });
  if (!data || data.storeId !== actor.storeId) throw new AppError("NOT_FOUND", "Sale not found");
  assertCan(actor, "revenue.view", { shiftOwnerId: data.shift.userId });

  const refundedQty = new Map<string, Prisma.Decimal>();
  const refundedAmount = new Map<string, Prisma.Decimal>();
  for (const r of data.refunds) {
    for (const i of r.items) {
      refundedQty.set(i.saleItemId, (refundedQty.get(i.saleItemId) ?? ZERO).plus(i.qty));
      refundedAmount.set(i.saleItemId, (refundedAmount.get(i.saleItemId) ?? ZERO).plus(i.lineTotal));
    }
  }
  return {
    saleId,
    items: data.items.map((i) => {
      const done = refundedQty.get(i.id) ?? ZERO;
      const doneAmount = refundedAmount.get(i.id) ?? ZERO;
      return {
        saleItemId: i.id,
        productId: i.productId,
        name: i.product.name,
        unitCode: i.product.unit.code,
        packageName: i.packageName,
        unitQty: i.unitQty.toFixed(3),
        qty: i.qty.toFixed(3),
        refundedQty: done.toFixed(3),
        remainingQty: i.qty.minus(done).toFixed(3),
        unitPrice: i.unitPrice.toFixed(2),
        lineTotal: i.lineTotal.toFixed(2),
        refundedAmount: doneAmount.toFixed(2),
        remainingAmount: i.lineTotal.minus(doneAmount).toFixed(2),
      };
    }),
    refunds: data.refunds.map(toRefundDto),
    // Чек в долг (H1): текущий долг клиента; возврат сначала уменьшает его. null — в чеке не было долга.
    customerDebt: data.customer && data.payments.some((p) => p.method === "DEBT") ? data.customer.debtBalance.toFixed(2) : null,
  };
}

// Разрешение на возвраты для кассира выдаёт и отзывает только владелец.
export async function setRefundPermission(actor: CurrentUser, rawUserId: string, raw: unknown) {
  const userId = saleIdSchema.parse(rawUserId);
  const { allowed } = refundPermissionSchema.parse(raw);
  if (actor.role !== "OWNER") throw new AppError("FORBIDDEN", "Forbidden");
  return withTenant(actor.tenantId, async (tx) => {
    const target = await tx.user.findUnique({ where: { id: userId }, select: { id: true, role: true, storeId: true } });
    if (!target || target.storeId !== actor.storeId) throw new AppError("NOT_FOUND", "User not found");
    if (target.role !== "CASHIER") throw new AppError("VALIDATION_ERROR", "Only cashiers need this permission");
    await tx.user.update({ where: { id: userId }, data: { refundAllowed: allowed } });
    return { userId, refundAllowed: allowed };
  });
}

// Разрешение кассиру менять цену в чеке (G3, D90) выдаёт и отзывает только владелец.
export async function setPriceOverridePermission(actor: CurrentUser, rawUserId: string, raw: unknown) {
  const userId = saleIdSchema.parse(rawUserId);
  const { allowed } = refundPermissionSchema.parse(raw);
  if (actor.role !== "OWNER") throw new AppError("FORBIDDEN", "Forbidden");
  return withTenant(actor.tenantId, async (tx) => {
    const target = await tx.user.findUnique({ where: { id: userId }, select: { id: true, role: true, storeId: true } });
    if (!target || target.storeId !== actor.storeId) throw new AppError("NOT_FOUND", "User not found");
    if (target.role !== "CASHIER") throw new AppError("VALIDATION_ERROR", "Only cashiers need this permission");
    await tx.user.update({ where: { id: userId }, data: { priceOverrideAllowed: allowed } });
    return { userId, priceOverrideAllowed: allowed };
  });
}

// Разрешение кассиру продавать в долг (насия, H1, D91) выдаёт и отзывает только владелец.
export async function setDebtPermission(actor: CurrentUser, rawUserId: string, raw: unknown) {
  const userId = saleIdSchema.parse(rawUserId);
  const { allowed } = refundPermissionSchema.parse(raw);
  if (actor.role !== "OWNER") throw new AppError("FORBIDDEN", "Forbidden");
  return withTenant(actor.tenantId, async (tx) => {
    const target = await tx.user.findUnique({ where: { id: userId }, select: { id: true, role: true, storeId: true } });
    if (!target || target.storeId !== actor.storeId) throw new AppError("NOT_FOUND", "User not found");
    if (target.role !== "CASHIER") throw new AppError("VALIDATION_ERROR", "Only cashiers need this permission");
    await tx.user.update({ where: { id: userId }, data: { debtAllowed: allowed } });
    return { userId, debtAllowed: allowed };
  });
}

// Может ли пользователь продавать в долг (для кассы; сервер проверяет право при каждой продаже).
export async function getDebtAccess(actor: CurrentUser): Promise<boolean> {
  if (can(actor, "sales.debt")) return true;
  if (actor.role !== "CASHIER") return false;
  const me = await withTenant(actor.tenantId, (tx) => tx.user.findUnique({ where: { id: actor.id }, select: { debtAllowed: true } }));
  return me?.debtAllowed === true;
}

// Может ли пользователь менять цену в чеке (для кассы; сервер проверяет право при каждой продаже).
export async function getPriceOverrideAccess(actor: CurrentUser): Promise<boolean> {
  if (can(actor, "sales.priceOverride")) return true;
  if (actor.role !== "CASHIER") return false;
  const me = await withTenant(actor.tenantId, (tx) => tx.user.findUnique({ where: { id: actor.id }, select: { priceOverrideAllowed: true } }));
  return me?.priceOverrideAllowed === true;
}

// Может ли пользователь оформлять возвраты (для показа кнопки; сервер проверяет право при каждом возврате).
export async function getRefundAccess(actor: CurrentUser): Promise<boolean> {
  if (can(actor, "sales.refund")) return true;
  if (actor.role !== "CASHIER") return false;
  const me = await withTenant(actor.tenantId, (tx) => tx.user.findUnique({ where: { id: actor.id }, select: { refundAllowed: true } }));
  return can(actor, "sales.refund", { refundGranted: me?.refundAllowed === true });
}

// Сумма возвратов по чекам списка: для пометки «Возврат» на странице «Чеки». Права — как у самих чеков (их список уже отфильтрован).
export async function refundedTotals(actor: CurrentUser, saleIds: string[]): Promise<Record<string, string>> {
  if (saleIds.length === 0) return {};
  const rows = await withTenant(actor.tenantId, (tx) =>
    tx.refund.groupBy({ by: ["saleId"], where: { saleId: { in: saleIds } }, _sum: { total: true } }),
  );
  return Object.fromEntries(rows.map((r) => [r.saleId, (r._sum.total ?? ZERO).toFixed(2)]));
}

// Кассиры магазина с признаком разрешения на возвраты — для страницы владельца. Остальные роли получают FORBIDDEN.
export async function listRefundCashiers(actor: CurrentUser) {
  if (actor.role !== "OWNER") throw new AppError("FORBIDDEN", "Forbidden");
  if (!actor.storeId) return { items: [] };
  const storeId = actor.storeId;
  const rows = await withTenant(actor.tenantId, (tx) =>
    tx.user.findMany({
      where: { storeId, role: "CASHIER", isActive: true },
      orderBy: { fullName: "asc" },
      select: { id: true, fullName: true, login: true, refundAllowed: true, priceOverrideAllowed: true, debtAllowed: true },
    }),
  );
  return {
    items: rows.map((r) => ({
      userId: r.id,
      fullName: r.fullName,
      login: r.login,
      refundAllowed: r.refundAllowed,
      priceOverrideAllowed: r.priceOverrideAllowed,
      debtAllowed: r.debtAllowed,
    })),
  };
}
