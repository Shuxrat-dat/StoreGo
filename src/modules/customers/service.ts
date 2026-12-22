import { Prisma } from "@/generated/prisma/client";
import { AppError } from "@/lib/errors";
import { assertCan } from "@/lib/permissions";
import { withTenant, type TenantTx } from "@/lib/tenant-context";
import type { CurrentUser } from "@/modules/auth/service";
import { assertTenantFeature } from "@/modules/tenants/service";
import { createCustomerSchema, customerIdSchema, searchCustomersSchema, updateCustomerSchema } from "./schema";

// Клиентская база (K1, D68), доступна с тарифа BUSINESS. Клиент: имя и телефон +998XXXXXXXXX, телефон уникален в магазине.
// Касса (customers.use) ищет, создаёт и привязывает клиента; кабинет (customers.edit) видит список, карточку и историю.
// Сумма покупок — чеки минус возвраты по ним.
const select = { id: true, name: true, phone: true, coinsBalance: true, debtBalance: true } as const;
type Row = { id: string; name: string; phone: string; coinsBalance: number; debtBalance: Prisma.Decimal };

const isUniqueViolation = (e: unknown) =>
  (typeof e === "object" && e !== null && (e as { code?: string }).code === "P2002") || String(e).includes("customers_tenant_id_phone_key");

// coins — баланс монет клиента (K2a); debt — остаток долга (насия, H1).
export const toCustomerDto = (r: Row) => ({ id: r.id, name: r.name, phone: r.phone, coins: r.coinsBalance, debt: r.debtBalance.toFixed(2) });
export type CustomerDto = ReturnType<typeof toCustomerDto>;

// Условие поиска: цифры в запросе — по телефону, иначе по имени (без учёта регистра).
function searchWhere(q: string): Prisma.CustomerWhereInput {
  if (!q) return {};
  const digits = q.replace(/[\s\-()+]/g, "");
  if (/^\d{3,}$/.test(digits)) return { phone: { contains: digits } };
  return { name: { contains: q, mode: "insensitive" } };
}

type Stats = { customerId: string; count: number; spent: Prisma.Decimal; lastAt: Date | null };

// Число чеков, сумма (чеки минус возвраты) и дата последней покупки по списку клиентов.
async function statsFor(tx: TenantTx, ids: string[]): Promise<Map<string, Stats>> {
  if (ids.length === 0) return new Map();
  const rows = await tx.$queryRaw<{ customer_id: string; cnt: number; total: Prisma.Decimal; refunded: Prisma.Decimal; last_at: Date | null }[]>`
    SELECT s.customer_id, count(*)::int AS cnt, coalesce(sum(s.total), 0) AS total,
           coalesce(sum(r.refunded), 0) AS refunded, max(s.created_at) AS last_at
    FROM sales s
    LEFT JOIN (SELECT sale_id, sum(total) AS refunded FROM refunds GROUP BY sale_id) r ON r.sale_id = s.id
    WHERE s.customer_id = ANY(${ids}::uuid[])
    GROUP BY s.customer_id`;
  return new Map(
    rows.map((r) => [
      r.customer_id,
      { customerId: r.customer_id, count: r.cnt, spent: new Prisma.Decimal(r.total).minus(new Prisma.Decimal(r.refunded)), lastAt: r.last_at },
    ]),
  );
}

const statsDto = (s: Stats | undefined) => ({
  salesCount: s?.count ?? 0,
  spent: (s?.spent ?? new Prisma.Decimal(0)).toFixed(2),
  lastPurchaseAt: s?.lastAt ? s.lastAt.toISOString() : null,
});

// Поиск для кассы: короткий список (имя и телефон), без сумм и истории.
export async function searchCustomers(actor: CurrentUser, raw: unknown) {
  assertCan(actor, "customers.use");
  const { q, limit } = searchCustomersSchema.parse(raw);
  return withTenant(actor.tenantId, async (tx) => {
    await assertTenantFeature(tx, actor.tenantId, "customers");
    const rows = await tx.customer.findMany({ where: searchWhere(q), select, orderBy: { name: "asc" }, take: limit });
    return { items: rows.map(toCustomerDto) };
  });
}

// Список для кабинета: с числом чеков, суммой и датой последней покупки.
export async function listCustomers(actor: CurrentUser, raw: unknown) {
  assertCan(actor, "customers.edit");
  const { q, page, limit } = searchCustomersSchema.parse(raw);
  return withTenant(actor.tenantId, async (tx) => {
    await assertTenantFeature(tx, actor.tenantId, "customers");
    const where = searchWhere(q);
    const [total, rows] = await Promise.all([
      tx.customer.count({ where }),
      tx.customer.findMany({ where, select: { ...select, createdAt: true }, orderBy: { name: "asc" }, skip: (page - 1) * limit, take: limit }),
    ]);
    const stats = await statsFor(tx, rows.map((r) => r.id));
    return {
      total,
      page,
      limit,
      items: rows.map((r) => ({ ...toCustomerDto(r), createdAt: r.createdAt.toISOString(), ...statsDto(stats.get(r.id)) })),
    };
  });
}

export async function createCustomer(actor: CurrentUser, raw: unknown) {
  assertCan(actor, "customers.use");
  const input = createCustomerSchema.parse(raw);
  try {
    return await withTenant(actor.tenantId, async (tx) => {
      await assertTenantFeature(tx, actor.tenantId, "customers");
      const created = await tx.customer.create({ data: { tenantId: actor.tenantId, name: input.name, phone: input.phone }, select });
      return toCustomerDto(created);
    });
  } catch (e) {
    if (!isUniqueViolation(e)) throw e;
    // Телефон уже есть: отдаём найденного клиента, чтобы кассир выбрал его, а не создавал дубль.
    const existing = await withTenant(actor.tenantId, (tx) =>
      tx.customer.findUnique({ where: { tenantId_phone: { tenantId: actor.tenantId, phone: input.phone } }, select }),
    );
    throw new AppError("CONFLICT", "Phone is already used", { reason: "PHONE_TAKEN", ...(existing ? { customer: toCustomerDto(existing) } : {}) });
  }
}

export async function updateCustomer(actor: CurrentUser, rawId: unknown, raw: unknown) {
  assertCan(actor, "customers.edit");
  const id = customerIdSchema.parse(rawId);
  const input = updateCustomerSchema.parse(raw);
  try {
    return await withTenant(actor.tenantId, async (tx) => {
      await assertTenantFeature(tx, actor.tenantId, "customers");
      if (!(await tx.customer.findUnique({ where: { id }, select: { id: true } }))) throw new AppError("NOT_FOUND", "Customer not found");
      const row = await tx.customer.update({ where: { id }, data: input, select });
      return toCustomerDto(row);
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new AppError("CONFLICT", "Phone is already used", { reason: "PHONE_TAKEN" });
    throw e;
  }
}

const HISTORY_LIMIT = 50;
const FAVORITES_LIMIT = 5;

// Карточка клиента: данные, итоги, последние чеки и любимые товары.
// Любимые — товары, которые клиент покупал в большем числе чеков (при равенстве — на большую сумму); возвраты не вычитаются.
export async function getCustomer(actor: CurrentUser, rawId: unknown) {
  assertCan(actor, "customers.edit");
  const id = customerIdSchema.parse(rawId);
  return withTenant(actor.tenantId, async (tx) => {
    await assertTenantFeature(tx, actor.tenantId, "customers");
    const customer = await tx.customer.findUnique({ where: { id }, select: { ...select, createdAt: true } });
    if (!customer) throw new AppError("NOT_FOUND", "Customer not found");
    const [stats, sales, favorites, coinHistory] = await Promise.all([
      statsFor(tx, [id]),
      tx.sale.findMany({ where: { customerId: id }, orderBy: { createdAt: "desc" }, take: HISTORY_LIMIT, select: { id: true, number: true, total: true, createdAt: true } }),
      tx.$queryRaw<{ product_id: string; name: string; unit_code: string; cnt: number; qty: Prisma.Decimal }[]>`
        SELECT si.product_id, p.name, u.code AS unit_code, count(DISTINCT si.sale_id)::int AS cnt, sum(si.qty * si.unit_qty) AS qty
        FROM sale_items si
        JOIN sales s ON s.id = si.sale_id
        JOIN products p ON p.id = si.product_id
        JOIN units u ON u.id = p.unit_id
        WHERE s.customer_id = ${id}::uuid
        GROUP BY si.product_id, p.name, u.code
        ORDER BY cnt DESC, sum(si.line_total) DESC, p.name ASC
        LIMIT ${FAVORITES_LIMIT}`,
      tx.coinLedger.findMany({ where: { customerId: id }, orderBy: { createdAt: "desc" }, take: HISTORY_LIMIT, select: { type: true, amount: true, saleId: true, note: true, createdAt: true } }),
    ]);
    const refunds = sales.length
      ? await tx.refund.groupBy({ by: ["saleId"], where: { saleId: { in: sales.map((s) => s.id) } }, _sum: { total: true } })
      : [];
    const refunded = new Map(refunds.map((r) => [r.saleId, r._sum.total ?? new Prisma.Decimal(0)]));
    return {
      ...toCustomerDto(customer),
      createdAt: customer.createdAt.toISOString(),
      ...statsDto(stats.get(id)),
      sales: sales.map((s) => ({
        id: s.id,
        number: s.number,
        createdAt: s.createdAt.toISOString(),
        total: s.total.toFixed(2),
        refunded: (refunded.get(s.id) ?? new Prisma.Decimal(0)).toFixed(2),
      })),
      coinHistory: coinHistory.map((c) => ({ type: c.type, amount: c.amount, saleId: c.saleId, note: c.note, createdAt: c.createdAt.toISOString() })),
      favorites: favorites.map((f) => ({ productId: f.product_id, name: f.name, unitCode: f.unit_code, salesCount: f.cnt, qty: new Prisma.Decimal(f.qty).toFixed(3) })),
    };
  });
}
