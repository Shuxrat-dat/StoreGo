import { Prisma } from "@/generated/prisma/client";
import { AppError } from "@/lib/errors";
import { assertCan, can } from "@/lib/permissions";
import { withTenant, type TenantTx } from "@/lib/tenant-context";
import type { CurrentUser } from "@/modules/auth/service";
import { recordAudit } from "@/modules/audit/service";
import { isQuantityAllowed } from "@/modules/catalog/schema";
import { applySaleDebt, debtBalanceOf } from "@/modules/customers/debt-service";
import { applyMovement, lockNumbering } from "@/modules/inventory/queries";
import { applySaleLoyalty, loyaltyOfSale, type SaleLoyalty } from "@/modules/loyalty/service";
import { detectLowStock, tryEnqueueEvent, type EventPayload } from "@/modules/notifications/events";
import { requireOpenShift } from "@/modules/shifts/service";
import { assertSubscriptionNotBlocked } from "@/modules/subscriptions/service";
import { assertTenantFeature } from "@/modules/tenants/service";
import { createSaleSchema, listSalesSchema, saleIdSchema } from "./schema";

const ZERO = new Prisma.Decimal(0);
const ONE = new Prisma.Decimal(1);

type SaleLine = {
  productId: string;
  name: string;
  // Ручная цена (G3): каталожная цена на момент продажи; null — цена не менялась.
  catalogPrice: Prisma.Decimal | null;
  packageId: string | null;
  packageName: string | null;
  unitQty: Prisma.Decimal;
  qty: Prisma.Decimal;
  unitPrice: Prisma.Decimal;
  costAtSale: Prisma.Decimal;
  lineTotal: Prisma.Decimal;
};

// Себестоимость базовой единицы для движения склада: costAtSale строки — за упаковку (F1b).
export function unitCostOf(line: { costAtSale: Prisma.Decimal; unitQty: Prisma.Decimal }): Prisma.Decimal {
  return line.unitQty.equals(ONE) ? line.costAtSale : line.costAtSale.div(line.unitQty).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

// Сумма строки округляется до целого сума (Q9, по умолчанию): весовой товар 0,333 кг × 8 500 = 2 830,5 → 2 831.
export function lineTotal(qty: Prisma.Decimal, unitPrice: Prisma.Decimal): Prisma.Decimal {
  return qty.mul(unitPrice).toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP);
}

const saleInclude = {
  items: { include: { product: { select: { name: true, unit: { select: { code: true } } } } } },
  payments: true,
  customer: { select: { id: true, name: true } },
} as const;

type SaleRow = Prisma.SaleGetPayload<{ include: typeof saleInclude }>;

// Чек для кассы и истории. Себестоимость (costAtSale) в чек не попадает.
// loyalty — монеты чека (списано, начислено, баланс); есть только в ответе на создание чека и его повтор.
// debt — остаток долга клиента после чека в долг (H1); тоже только в ответе на создание и повтор.
function toReceipt(row: SaleRow, loyalty: SaleLoyalty | null = null, debt: { balance: string } | null = null) {
  return {
    id: row.id,
    number: row.number,
    clientUuid: row.clientUuid,
    shiftId: row.shiftId,
    createdAt: row.createdAt.toISOString(),
    total: row.total.toFixed(2),
    status: row.status,
    fiscalStatus: row.fiscalStatus,
    items: row.items.map((i) => ({
      productId: i.productId,
      name: i.product.name,
      unitCode: i.product.unit.code,
      // Упаковка (F1b): qty и unitPrice — за упаковку, в ней unitQty базовых единиц. У штуки packageId = null.
      packageId: i.packageId,
      packageName: i.packageName,
      unitQty: i.unitQty.toFixed(3),
      // Ручная цена (G3): каталожная цена, если цену меняли на кассе; иначе null.
      catalogPrice: i.catalogPrice?.toFixed(2) ?? null,
      qty: i.qty.toFixed(3),
      unitPrice: i.unitPrice.toFixed(2),
      lineTotal: i.lineTotal.toFixed(2),
    })),
    payments: row.payments.map((p) => ({ method: p.method, amount: p.amount.toFixed(2) })),
    customer: row.customer ? { id: row.customer.id, name: row.customer.name } : null,
    loyalty,
    debt,
  };
}

export type Receipt = ReturnType<typeof toReceipt>;

const isUniqueViolation = (e: unknown) =>
  typeof e === "object" && e !== null && (e as { code?: string }).code === "P2002";

async function findByClientUuid(tx: TenantTx, tenantId: string, clientUuid: string) {
  return tx.sale.findUnique({ where: { tenantId_clientUuid: { tenantId, clientUuid } }, include: saleInclude });
}

// Повтор чужого client_uuid не должен показывать чужой чек.
async function existingResult(tx: TenantTx, actor: CurrentUser, row: SaleRow) {
  if (row.createdBy !== actor.id) throw new AppError("CONFLICT", "clientUuid already used");
  const loyalty = row.customerId ? await loyaltyOfSale(tx, row.id, row.customerId) : null;
  const debt = row.customerId && row.payments.some((p) => p.method === "DEBT") ? { balance: (await debtBalanceOf(tx, row.customerId)).toFixed(2) } : null;
  return { receipt: toReceipt(row, loyalty, debt), created: false, negativeStock: [] as string[] };
}

// Продажа — одна транзакция: чек + позиции + оплаты + движения + остатки (ARCHITECTURE.md).
// Повтор с тем же client_uuid возвращает уже проведённый чек (created: false). Остаток продажу не блокирует (D14).
export async function createSale(actor: CurrentUser, raw: unknown) {
  assertCan(actor, "sales.create");
  await assertSubscriptionNotBlocked(actor.tenantId);
  if (!actor.storeId) throw new AppError("VALIDATION_ERROR", "User has no store");
  const storeId = actor.storeId;
  const input = createSaleSchema.parse(raw);
  // Уведомления о остатках: собираются в транзакции, в очередь ставятся только после её успешного завершения.
  const pending: EventPayload[] = [];

  try {
    const result = await withTenant(actor.tenantId, async (tx) => {
      const existing = await findByClientUuid(tx, actor.tenantId, input.clientUuid);
      if (existing) return existingResult(tx, actor, existing);

      // FOR SHARE: закрытие смены (FOR UPDATE) дождётся завершения продажи и учтёт её в ожидаемой сумме.
      await tx.$executeRaw`SELECT id FROM shifts WHERE id = ${input.shiftId}::uuid FOR SHARE`;
      await requireOpenShift(tx, actor, input.shiftId);

      // Клиент привязывается только при создании чека: нужны право, тариф BUSINESS и клиент этого магазина.
      if (input.customerId) {
        assertCan(actor, "customers.use");
        await assertTenantFeature(tx, actor.tenantId, "customers");
        if (!(await tx.customer.findUnique({ where: { id: input.customerId }, select: { id: true } }))) {
          throw new AppError("NOT_FOUND", "Customer not found");
        }
      }

      // Право на ручную цену проверяется один раз на чек: кассиру его выдаёт владелец (users.price_override_allowed).
      let overrideChecked = false;
      const assertPriceOverride = async () => {
        if (overrideChecked) return;
        const me = await tx.user.findUnique({ where: { id: actor.id }, select: { priceOverrideAllowed: true } });
        assertCan(actor, "sales.priceOverride", { priceOverrideGranted: me?.priceOverrideAllowed === true });
        overrideChecked = true;
      };
      const lines: SaleLine[] = [];
      for (const item of input.items) {
        const product = await tx.product.findUnique({
          where: { id: item.productId },
          select: { id: true, name: true, salePrice: true, avgCost: true, isActive: true, unit: { select: { allowsFraction: true } } },
        });
        if (!product) throw new AppError("NOT_FOUND", "Product not found");
        if (!product.isActive) throw new AppError("VALIDATION_ERROR", "Product is inactive");
        // Упаковка (F1b, D89): продаётся целыми упаковками по своей цене; себестоимость — средняя за единицу × количество в упаковке.
        const pkg = item.packageId
          ? await tx.productPackage.findFirst({ where: { id: item.packageId, productId: product.id }, select: { id: true, name: true, qty: true, salePrice: true } })
          : null;
        if (item.packageId && !pkg) throw new AppError("NOT_FOUND", "Package not found");
        const catalog = pkg ? pkg.salePrice : product.salePrice;
        const unitQty = pkg ? pkg.qty : ONE;
        // Ручная цена (G3, D90): право проверяется на сервере, ограничение одно — цена больше нуля.
        const manual = item.manualPrice === true;
        if (manual) await assertPriceOverride();
        const price = manual ? new Prisma.Decimal(item.unitPrice) : catalog;
        if (manual && price.lte(ZERO)) throw new AppError("VALIDATION_ERROR", "Manual price must be positive", { reason: "PRICE_INVALID" });
        // Цена 0 значит «цена не указана» (товар из готовой базы, B4): не продаётся, пока владелец не задаст цену.
        if (!manual && price.lte(ZERO)) {
          throw new AppError("VALIDATION_ERROR", "Product has no price", { reason: "PRICE_NOT_SET", productId: product.id });
        }
        const qty = new Prisma.Decimal(item.qty);
        if (qty.lte(ZERO) || !isQuantityAllowed(pkg ? false : product.unit.allowsFraction, item.qty)) {
          throw new AppError("VALIDATION_ERROR", "Quantity is not allowed for the product unit");
        }
        // Цену задаёт сервер: если цена изменилась, касса должна обновить каталог.
        if (!manual && !price.equals(new Prisma.Decimal(item.unitPrice))) {
          throw new AppError("VALIDATION_ERROR", "Price has changed");
        }
        lines.push({
          productId: product.id,
          name: pkg ? `${product.name} (${pkg.name})` : product.name,
          catalogPrice: manual && !price.equals(catalog) ? catalog : null,
          packageId: pkg?.id ?? null,
          packageName: pkg?.name ?? null,
          unitQty,
          qty,
          unitPrice: price,
          costAtSale: product.avgCost.mul(unitQty).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP),
          lineTotal: lineTotal(qty, price),
        });
      }

      const total = lines.reduce((sum, l) => sum.plus(l.lineTotal), ZERO);
      const paid = input.payments.reduce((sum, p) => sum.plus(new Prisma.Decimal(p.amount)), ZERO);
      if (!paid.equals(total)) throw new AppError("VALIDATION_ERROR", "Payments do not match the total");
      if (input.payments.some((p) => new Prisma.Decimal(p.amount).lte(ZERO))) {
        throw new AppError("VALIDATION_ERROR", "Payment amount must be positive");
      }
      // Монеты (K2a): целое число, только с клиентом в чеке; лимит и баланс проверяет applySaleLoyalty.
      const coinsPayment = input.payments.find((p) => p.method === "COINS");
      const coinsPaid = coinsPayment ? new Prisma.Decimal(coinsPayment.amount) : ZERO;
      if (coinsPaid.gt(ZERO) && (!coinsPaid.isInteger() || !input.customerId)) {
        throw new AppError("VALIDATION_ERROR", "Coins need a customer and a whole amount", { reason: "COINS_INVALID" });
      }
      // В долг (насия, H1, D91): только с клиентом в чеке; кассиру нужно разрешение владельца. Лимита долга нет.
      const debtPayment = input.payments.find((p) => p.method === "DEBT");
      const debtPaid = debtPayment ? new Prisma.Decimal(debtPayment.amount) : ZERO;
      if (debtPaid.gt(ZERO)) {
        if (!input.customerId) throw new AppError("VALIDATION_ERROR", "Debt needs a customer", { reason: "DEBT_NO_CUSTOMER" });
        const me = await tx.user.findUnique({ where: { id: actor.id }, select: { debtAllowed: true } });
        assertCan(actor, "sales.debt", { debtGranted: me?.debtAllowed === true });
      }

      await lockNumbering(tx, actor.tenantId, "sale");
      const last = await tx.sale.aggregate({ _max: { number: true } });
      const sale = await tx.sale.create({
        data: {
          tenantId: actor.tenantId,
          storeId,
          shiftId: input.shiftId,
          clientUuid: input.clientUuid,
          number: (last._max.number ?? 0) + 1,
          total,
          createdBy: actor.id,
          customerId: input.customerId ?? null,
        },
      });
      await tx.saleItem.createMany({
        data: lines.map((l) => ({
          tenantId: actor.tenantId,
          saleId: sale.id,
          productId: l.productId,
          packageId: l.packageId,
          packageName: l.packageName,
          unitQty: l.unitQty,
          catalogPrice: l.catalogPrice,
          qty: l.qty,
          unitPrice: l.unitPrice,
          costAtSale: l.costAtSale,
          lineTotal: l.lineTotal,
        })),
      });
      // Ручная цена (G3): каждая изменённая строка — в журнал и в мгновенное уведомление (после транзакции).
      for (const l of lines) {
        if (!l.catalogPrice) continue;
        const change = { number: sale.number, name: l.name, from: l.catalogPrice.toFixed(2), to: l.unitPrice.toFixed(2) };
        await recordAudit(tx, actor, { action: "sale.price_override", entity: "sale", entityId: sale.id, details: change });
        pending.push({ event: "manual_price", ...change, cashier: actor.fullName });
      }
      await tx.payment.createMany({
        data: input.payments.map((p) => ({ tenantId: actor.tenantId, saleId: sale.id, method: p.method, amount: p.amount })),
      });
      const loyalty = input.customerId
        ? await applySaleLoyalty(tx, { actor, saleId: sale.id, customerId: input.customerId, total, coinsPaid: coinsPaid.toNumber(), debtPaid: debtPaid.toNumber(), lines: lines.map((l) => ({ productId: l.productId, lineTotal: l.lineTotal })) })
        : null;
      const debtBalance = debtPaid.gt(ZERO) ? await applySaleDebt(tx, { actor, saleId: sale.id, customerId: input.customerId!, amount: debtPaid }) : null;
      for (const l of lines) {
        await applyMovement(tx, {
          tenantId: actor.tenantId,
          storeId,
          productId: l.productId,
          type: "SALE",
          // Склад ведётся в базовых единицах: упаковка списывает qty × unitQty по себестоимости единицы.
          qty: l.qty.mul(l.unitQty).negated(),
          unitCost: unitCostOf(l),
          refType: "sale",
          refId: sale.id,
          createdBy: actor.id,
        });
      }

      // Продажа сверх остатка проходит, но отмечается: остаток стал отрицательным (расхождение для склада).
      const negative = await tx.stockBalance.findMany({
        where: { storeId, productId: { in: lines.map((l) => l.productId) }, qty: { lt: 0 } },
        select: { productId: true },
      });
      const sold = new Map<string, Prisma.Decimal>();
      for (const l of lines) sold.set(l.productId, (sold.get(l.productId) ?? ZERO).plus(l.qty.mul(l.unitQty)));
      pending.push(...(await detectLowStock(tx, storeId, sold)));
      await recordAudit(tx, actor, {
        action: "sale.create",
        entity: "sale",
        entityId: sale.id,
        details: { number: sale.number, total: total.toFixed(2), itemsCount: lines.length, shiftId: input.shiftId, ...(debtPaid.gt(ZERO) ? { debt: debtPaid.toFixed(2) } : {}) },
      });
      const row = await tx.sale.findUniqueOrThrow({ where: { id: sale.id }, include: saleInclude });
      return { receipt: toReceipt(row, loyalty, debtBalance ? { balance: debtBalance.toFixed(2) } : null), created: true, negativeStock: negative.map((n) => n.productId) };
    });
    if (result.created) for (const event of pending) await tryEnqueueEvent(actor.tenantId, storeId, event);
    return result;
  } catch (e) {
    // Две одновременные отправки одного чека: вторая получает уже созданный.
    if (isUniqueViolation(e)) {
      const replay = await withTenant(actor.tenantId, async (tx) => {
        const existing = await findByClientUuid(tx, actor.tenantId, input.clientUuid);
        return existing ? existingResult(tx, actor, existing) : null;
      });
      if (replay) return replay;
    }
    throw e;
  }
}

// Чеки: владелец и администратор — по магазину, кассир — только своих смен.
export async function listSales(actor: CurrentUser, raw: unknown) {
  assertCan(actor, "revenue.view", { shiftOwnerId: actor.id });
  if (!actor.storeId) return { items: [] };
  const storeId = actor.storeId;
  const query = listSalesSchema.parse(raw);
  const onlyOwn = !can(actor, "revenue.view", { shiftOwnerId: "" });
  const rows = await withTenant(actor.tenantId, (tx) =>
    tx.sale.findMany({
      where: {
        storeId,
        ...(query.shiftId ? { shiftId: query.shiftId } : {}),
        ...(onlyOwn ? { shift: { userId: actor.id } } : {}),
      },
      orderBy: { number: "desc" },
      take: 50,
      include: saleInclude,
    }),
  );
  return { items: rows.map((r) => toReceipt(r)) };
}

export async function getSale(actor: CurrentUser, rawId: string) {
  const id = saleIdSchema.parse(rawId);
  const row = await withTenant(actor.tenantId, (tx) =>
    tx.sale.findUnique({ where: { id }, include: { ...saleInclude, shift: { select: { userId: true } } } }),
  );
  if (!row) throw new AppError("NOT_FOUND", "Sale not found");
  assertCan(actor, "revenue.view", { shiftOwnerId: row.shift.userId });
  return toReceipt(row);
}
