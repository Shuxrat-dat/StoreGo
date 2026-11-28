import { Prisma } from "@/generated/prisma/client";
import { AppError } from "@/lib/errors";
import { assertCan, can } from "@/lib/permissions";
import { withTenant, type TenantTx } from "@/lib/tenant-context";
import type { CurrentUser } from "@/modules/auth/service";
import { lossesInRange, refundsByDay, refundsByProduct, salesByDay, salesByProduct } from "./queries";
import { DEFAULT_REPORT_DAYS, MAX_REPORT_DAYS, productsQuerySchema, profitSettingsSchema, reportRangeSchema } from "./schema";

const ZERO = new Prisma.Decimal(0);
const DAY_MS = 24 * 60 * 60 * 1000;
const money = (d: Prisma.Decimal) => d.toFixed(2);

const todayInTashkent = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tashkent" }).format(new Date());
const parseDay = (day: string): number => {
  const ms = Date.parse(`${day}T00:00:00Z`);
  if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== day) throw new AppError("VALIDATION_ERROR", "Invalid date");
  return ms;
};
const formatDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

// Период отчёта: не указан — последние 7 дней по сегодня (Ташкент); не длиннее 366 дней.
export function resolveRange(raw: { from?: string; to?: string }): { from: string; to: string; days: number } {
  const to = raw.to ?? todayInTashkent();
  const toMs = parseDay(to);
  const from = raw.from ?? formatDay(toMs - (DEFAULT_REPORT_DAYS - 1) * DAY_MS);
  const days = Math.round((toMs - parseDay(from)) / DAY_MS) + 1;
  if (days < 1) throw new AppError("VALIDATION_ERROR", "Period start is after its end");
  if (days > MAX_REPORT_DAYS) throw new AppError("VALIDATION_ERROR", "Period is too long", { reason: "too_long" });
  return { from, to, days };
}

function requireStore(actor: CurrentUser): string {
  if (!actor.storeId) throw new AppError("VALIDATION_ERROR", "User has no store");
  return actor.storeId;
}

// Выручку видят владелец и администратор (revenue.view без «своей смены»: кассир и кладовщик — нет).
// Себестоимость и прибыль — владелец всегда, администратор только если владелец включил (D19, D80).
export async function canSeeProfit(tx: TenantTx, actor: CurrentUser): Promise<boolean> {
  if (actor.role === "OWNER") return true;
  const row = await tx.profitSettings.findUnique({ where: { tenantId: actor.tenantId } });
  return can(actor, "profit.view", { adminProfitEnabled: row?.adminProfitEnabled === true });
}

type Acc = { rev: Prisma.Decimal; cost: Prisma.Decimal; unknown: number; docs: number };
const emptyAcc = (): Acc => ({ rev: ZERO, cost: ZERO, unknown: 0, docs: 0 });

// Итоги и дни за период. Выручка = продажи − возвраты; себестоимость = себестоимость проданного − себестоимость возвращённого.
// Суммы складываются без округления, округляется только результат при выводе.
export async function getOverview(actor: CurrentUser, raw: unknown) {
  assertCan(actor, "revenue.view");
  const storeId = requireStore(actor);
  const range = resolveRange(reportRangeSchema.parse(raw));
  return withTenant(actor.tenantId, async (tx) => {
    const withProfit = await canSeeProfit(tx, actor);
    const sales = await salesByDay(tx, storeId, range.from, range.to);
    const refunds = await refundsByDay(tx, storeId, range.from, range.to);
    // Потери (списания и ревизии) — только тем, кто видит прибыль: это суммы по себестоимости.
    const losses = withProfit ? new Prisma.Decimal((await lossesInRange(tx, storeId, range.from, range.to))[0]?.losses ?? 0) : ZERO;

    const days = new Map<string, { sold: Acc; back: Acc }>();
    const slot = (day: string) => days.get(day) ?? days.set(day, { sold: emptyAcc(), back: emptyAcc() }).get(day)!;
    for (const r of sales) slot(r.day).sold = { rev: r.rev, cost: r.cost, unknown: Number(r.unknown), docs: Number(r.docs) };
    for (const r of refunds) slot(r.day).back = { rev: r.rev, cost: r.cost, unknown: Number(r.unknown), docs: Number(r.docs) };

    const total = { rev: ZERO, cost: ZERO, salesCount: 0, refundsCount: 0, refundsTotal: ZERO, unknown: 0 };
    const rows = [...days.entries()]
      .sort((a, b) => (a[0] < b[0] ? 1 : -1))
      .map(([day, { sold, back }]) => {
        const rev = sold.rev.minus(back.rev);
        const cost = sold.cost.minus(back.cost);
        total.rev = total.rev.plus(rev);
        total.cost = total.cost.plus(cost);
        total.salesCount += sold.docs;
        total.refundsCount += back.docs;
        total.refundsTotal = total.refundsTotal.plus(back.rev);
        total.unknown += sold.unknown;
        return {
          day,
          salesCount: sold.docs,
          revenue: money(rev),
          ...(withProfit ? { cost: money(cost), profit: money(rev.minus(cost)) } : {}),
        };
      });

    return {
      range,
      canSeeProfit: withProfit,
      summary: {
        revenue: money(total.rev),
        salesCount: total.salesCount,
        refundsCount: total.refundsCount,
        refundsTotal: money(total.refundsTotal),
        ...(withProfit
          ? {
              cost: money(total.cost),
              profit: money(total.rev.minus(total.cost)),
              unknownCostLines: total.unknown,
              // H3: потери (списания и разница ревизий) и прибыль с их учётом.
              losses: money(losses),
              netProfit: money(total.rev.minus(total.cost).minus(losses)),
            }
          : {}),
      },
      days: rows,
    };
  });
}

// Товары за период: количество, выручка (с учётом возвратов), себестоимость и прибыль. Сортировка по прибыли доступна
// только тем, кто видит прибыль; остальным вместо неё — по выручке.
export async function getProducts(actor: CurrentUser, raw: unknown) {
  assertCan(actor, "revenue.view");
  const storeId = requireStore(actor);
  const query = productsQuerySchema.parse(raw);
  const range = resolveRange(query);
  return withTenant(actor.tenantId, async (tx) => {
    const withProfit = await canSeeProfit(tx, actor);
    const sort = query.sort === "profit" && !withProfit ? "revenue" : query.sort;
    const sold = await salesByProduct(tx, storeId, range.from, range.to);
    const back = await refundsByProduct(tx, storeId, range.from, range.to);
    const backBy = new Map(back.map((b) => [b.pid, b]));

    const rows = sold
      .map((s) => {
        const b = backBy.get(s.pid);
        const qty = s.qty.minus(b?.qty ?? ZERO);
        const rev = s.rev.minus(b?.rev ?? ZERO);
        const cost = s.cost.minus(b?.cost ?? ZERO);
        return { s, qty, rev, cost, profit: rev.minus(cost) };
      })
      .filter((r) => !(r.qty.isZero() && r.rev.isZero()))
      .sort((a, b) => {
        const key = sort === "profit" ? b.profit.comparedTo(a.profit) : sort === "qty" ? b.qty.comparedTo(a.qty) : b.rev.comparedTo(a.rev);
        return key || a.s.name.localeCompare(b.s.name);
      })
      .slice(0, query.limit)
      .map((r) => ({
        productId: r.s.pid,
        name: r.s.name,
        unitCode: r.s.unit_code,
        qty: r.qty.toFixed(3),
        revenue: money(r.rev),
        ...(withProfit ? { cost: money(r.cost), profit: money(r.profit), costUnknown: Number(r.s.unknown) > 0 } : {}),
      }));
    return { range, canSeeProfit: withProfit, sort, items: rows };
  });
}

// Настройка владельца: видит ли администратор себестоимость и прибыль. Читает и меняет только владелец.
export async function getProfitSettings(actor: CurrentUser) {
  if (actor.role !== "OWNER") throw new AppError("FORBIDDEN", "Forbidden");
  const row = await withTenant(actor.tenantId, (tx) => tx.profitSettings.findUnique({ where: { tenantId: actor.tenantId } }));
  return { adminProfitEnabled: row?.adminProfitEnabled === true };
}

export async function updateProfitSettings(actor: CurrentUser, raw: unknown) {
  if (actor.role !== "OWNER") throw new AppError("FORBIDDEN", "Forbidden");
  const input = profitSettingsSchema.parse(raw);
  const data = { adminProfitEnabled: input.adminProfitEnabled, updatedBy: actor.id };
  const row = await withTenant(actor.tenantId, (tx) =>
    tx.profitSettings.upsert({ where: { tenantId: actor.tenantId }, create: { tenantId: actor.tenantId, ...data }, update: data }),
  );
  return { adminProfitEnabled: row.adminProfitEnabled };
}
