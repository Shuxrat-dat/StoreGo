import { Prisma } from "@/generated/prisma/client";
import { formatMoney } from "@/lib/format";
import type { Locale } from "@/lib/i18n/config";
import { unitLabel } from "@/lib/i18n/messages";
import { notifyTranslate, type NotifyKey } from "@/lib/i18n/notify-messages";
import { can, type Role } from "@/lib/permissions";
import type { TenantTx } from "@/lib/tenant-context";
import { loadForecast, type Forecast } from "@/modules/inventory/forecast";
import { formatQty } from "./digest";
import { suppliersDueOn } from "@/modules/purchasing/supplier-debt";
import { buildSnapshot, displayDate, tashkentDate, tashkentTime, TOP_LIMIT, type DailyReportSnapshot, type DormantInfo } from "./report";
import { renderBuyList } from "./stock-text";

// Утренние сообщения (09:00 по Ташкенту): сводка за вчера (вид MORNING) и закупка (вид MORNING_BUY).
// Снимки общие для получателей магазина; что показать, решается при отправке по роли получателя.

export const DORMANT_DAYS = 30; // «без движения»: ни продажи, ни прихода за столько дней
export const DORMANT_SHOWN = 10; // сколько названий показываем

const D = (v: string | number | Prisma.Decimal) => new Prisma.Decimal(v);
const ZERO = D(0);

// Топ товаров по прибыли за день reportDate (по Ташкенту): прибыль чека минус себестоимость на момент продажи,
// возвраты дня вычтены. Товар, у которого хоть в одной проданной или возвращённой позиции себестоимость неизвестна (0),
// в топ не попадает: его прибыль была бы завышена.
async function loadTopProfit(tx: TenantTx, storeId: string, reportDate: string): Promise<NonNullable<DailyReportSnapshot["topProfit"]>> {
  const sold = await tx.$queryRaw<{ pid: string; name: string; unit_code: string; qty: Prisma.Decimal; profit: Prisma.Decimal; unknown: boolean }[]>`
    SELECT si.product_id AS pid, p.name, un.code AS unit_code, sum(si.qty * si.unit_qty) AS qty,
           sum(si.line_total - si.qty * si.cost_at_sale) AS profit, bool_or(si.cost_at_sale <= 0) AS unknown
    FROM sale_items si
    JOIN sales s ON s.id = si.sale_id
    JOIN products p ON p.id = si.product_id
    JOIN units un ON un.id = p.unit_id
    WHERE s.store_id = ${storeId}::uuid AND (s.created_at AT TIME ZONE 'Asia/Tashkent')::date = ${reportDate}::date
    GROUP BY si.product_id, p.name, un.code`;
  const back = await tx.$queryRaw<{ pid: string; qty: Prisma.Decimal; profit: Prisma.Decimal; unknown: boolean }[]>`
    SELECT ri.product_id AS pid, sum(ri.qty * ri.unit_qty) AS qty,
           sum(ri.line_total - ri.qty * ri.cost_at_sale) AS profit, bool_or(ri.cost_at_sale <= 0) AS unknown
    FROM refund_items ri
    JOIN refunds r ON r.id = ri.refund_id
    WHERE r.store_id = ${storeId}::uuid AND (r.created_at AT TIME ZONE 'Asia/Tashkent')::date = ${reportDate}::date
    GROUP BY ri.product_id`;
  const returned = new Map(back.map((b) => [b.pid, b]));

  return sold
    .flatMap((s) => {
      const r = returned.get(s.pid);
      if (s.unknown || r?.unknown) return [];
      const profit = s.profit.minus(r?.profit ?? ZERO);
      return profit.gt(0) ? [{ productId: s.pid, name: s.name, unitCode: s.unit_code, qty: s.qty.minus(r?.qty ?? ZERO), profit }] : [];
    })
    .sort((a, b) => b.profit.comparedTo(a.profit) || a.name.localeCompare(b.name))
    .slice(0, TOP_LIMIT)
    .map((i) => ({ productId: i.productId, name: i.name, unitCode: i.unitCode, qty: i.qty.toFixed(3), profit: i.profit.toFixed(2) }));
}

// Товары с остатком больше нуля, по которым за DORMANT_DAYS дней (до сегодняшнего дня включительно) не было ни продажи, ни прихода.
// Сначала самые «дорогие» (остаток × средняя себестоимость).
async function loadDormant(tx: TenantTx, storeId: string, reportDate: string): Promise<DormantInfo> {
  const rows = await tx.$queryRaw<{ id: string; name: string; unit_code: string; qty: Prisma.Decimal; avg_cost: Prisma.Decimal }[]>`
    SELECT p.id, p.name, u.code AS unit_code, b.qty, p.avg_cost
    FROM products p
    JOIN units u ON u.id = p.unit_id
    JOIN stock_balances b ON b.product_id = p.id AND b.store_id = ${storeId}::uuid
    WHERE p.is_active AND b.qty > 0
      AND NOT EXISTS (
        SELECT 1 FROM stock_movements m
        WHERE m.store_id = ${storeId}::uuid AND m.product_id = p.id AND m.type IN ('SALE', 'PURCHASE')
          AND (m.created_at AT TIME ZONE 'Asia/Tashkent')::date > ${reportDate}::date - ${DORMANT_DAYS}::int
      )
    ORDER BY b.qty * p.avg_cost DESC, p.name`;
  const known = rows.filter((r) => r.avg_cost.gt(0));
  return {
    count: rows.length,
    items: rows.slice(0, DORMANT_SHOWN).map((r) => ({ productId: r.id, name: r.name, unitCode: r.unit_code, qty: r.qty.toFixed(3) })),
    frozen: known.reduce((acc, r) => acc.plus(r.qty.mul(r.avg_cost)), ZERO).toFixed(2),
    frozenUnknown: rows.length - known.length,
  };
}

// Поставщики, которым платить сегодня (по сроку прихода), и просроченные (H4). Пусто — поле не добавляется.
async function supplierDueBlock(tx: TenantTx, storeId: string, today: string): Promise<Pick<DailyReportSnapshot, "supplierDue">> {
  const due = await suppliersDueOn(tx, storeId, today);
  return due.length > 0 ? { supplierDue: due } : {};
}

// Снимок вчерашнего дня плюс выручка и число чеков того же дня недели неделей раньше (prevDate), топ по прибыли и «лежачие» товары.
export async function buildMorningSnapshot(
  tx: TenantTx,
  args: { storeId: string; storeName: string; reportDate: string; prevDate: string; now?: Date },
): Promise<DailyReportSnapshot> {
  const { storeId, storeName, reportDate, prevDate, now } = args;
  const day = await buildSnapshot(tx, { storeId, storeName, reportDate, now });
  const prev = await buildSnapshot(tx, { storeId, storeName, reportDate: prevDate, now });
  return {
    ...day,
    prevWeek: { date: prevDate, salesCount: prev.salesCount, revenue: prev.revenue },
    topProfit: await loadTopProfit(tx, storeId, reportDate),
    dormant: await loadDormant(tx, storeId, reportDate),
    ...(await supplierDueBlock(tx, storeId, tashkentDate(now ?? new Date()))),
  };
}

// Текст сводки под роль. Деньги — только с revenue.view (владелец, администратор), прибыль, маржа, топ по прибыли и замороженные
// деньги — только с profit.view (владелец). null — отправлять нечего: роль без права на деньги или за вчера не было ни продаж,
// ни возвратов (пустых сообщений нет).
export function renderMorningForRole(args: { snapshot: DailyReportSnapshot; role: Role; locale: Locale }): string | null {
  const { snapshot: s, role, locale } = args;
  const actor = { id: "report", role };
  if (!can(actor, "revenue.view")) return null;
  // Пустой день без продаж не присылается, если только не нужно напомнить об оплате поставщикам (H4).
  if (s.salesCount === 0 && !s.refundsCount && !s.supplierDue?.length) return null;

  const t = (key: NotifyKey, vars?: Record<string, string | number>) => notifyTranslate(locale, key, vars);
  const money = (v: string) => formatMoney(v, t("report.currency"));
  const revenue = D(s.revenue);
  const seesProfit = can(actor, "profit.view");

  const lines = [t("morning.header", { date: displayDate(s.reportDate), store: s.storeName }), t("report.revenue", { amount: money(s.revenue) })];
  // Средний чек = выручка (за вычетом возвратов) / число чеков.
  if (s.salesCount > 0) lines.push(t("morning.checks", { count: s.salesCount, avg: money(revenue.div(s.salesCount).toDecimalPlaces(2).toFixed(2)) }));

  const prev = s.prevWeek;
  if (prev && D(prev.revenue).gt(0)) {
    const pct = revenue.minus(prev.revenue).div(prev.revenue).mul(100).round().toNumber();
    const sign = pct > 0 ? "+" : pct < 0 ? "−" : "";
    lines.push(t("morning.vsWeek", { date: displayDate(prev.date), pct: `${sign}${Math.abs(pct)}`, amount: money(prev.revenue) }));
  }

  if (s.profit !== undefined && seesProfit) {
    lines.push(
      revenue.gt(0)
        ? t("morning.profit", { amount: money(s.profit), margin: D(s.profit).div(revenue).mul(100).toDecimalPlaces(1).toString().replace(".", ",") })
        : t("report.profit", { amount: money(s.profit) }),
    );
  }

  lines.push(t("report.cash", { amount: money(s.cash) }), t("report.card", { amount: money(s.card) }));
  if (s.coins !== undefined) lines.push(t("report.coins", { amount: money(s.coins) }));
  if (s.refundsCount) lines.push(t("report.refunds", { count: s.refundsCount, amount: money(s.refundsTotal ?? "0.00") }));

  if (seesProfit && s.topProfit && s.topProfit.length > 0) {
    lines.push(t("morning.top.title"));
    s.topProfit.forEach((p, i) =>
      lines.push(t("morning.top.line", { n: i + 1, name: p.name, qty: formatQty(p.qty), unit: unitLabel(locale, p.unitCode), amount: money(p.profit) })),
    );
  }

  const dormant = s.dormant;
  if (dormant && dormant.count > 0) {
    lines.push(t("morning.dormant.title", { count: dormant.count }));
    for (const i of dormant.items) lines.push(t("morning.dormant.line", { name: i.name, qty: formatQty(i.qty), unit: unitLabel(locale, i.unitCode) }));
    const hidden = dormant.count - dormant.items.length;
    if (hidden > 0) lines.push(t("buy.more", { count: hidden }));
    // Деньги, замороженные в остатках, — по средней себестоимости: это закупочные цены, их видит только владелец.
    if (seesProfit && D(dormant.frozen).gt(0)) {
      lines.push(
        dormant.frozenUnknown > 0
          ? t("morning.dormant.frozenPartial", { amount: money(dormant.frozen), count: dormant.frozenUnknown })
          : t("morning.dormant.frozen", { amount: money(dormant.frozen) }),
      );
    }
  }
  // Оплатить поставщикам (H4): владельцу и администратору — у них есть право suppliers.pay.
  if (s.supplierDue?.length && can(actor, "suppliers.pay")) {
    lines.push(t("morning.suppliers.title"));
    for (const d of s.supplierDue) {
      lines.push(t(d.overdue ? "morning.suppliers.overdue" : "morning.suppliers.today", { name: d.name, amount: money(d.amount), date: displayDate(d.dueDate) }));
    }
  }
  return lines.join("\n");
}

// ---- Закупка (вид MORNING_BUY): тот же прогноз, что у /ombor, за 14 дней, заканчивающихся вчера ----

export type BuySnapshot = { storeName: string; reportDate: string; generatedAt: string; forecast: Forecast };

export async function buildBuySnapshot(
  tx: TenantTx,
  args: { storeId: string; storeName: string; reportDate: string; from: string; now?: Date },
): Promise<BuySnapshot> {
  const { storeId, storeName, reportDate, from, now } = args;
  return { storeName, reportDate, generatedAt: (now ?? new Date()).toISOString(), forecast: await loadForecast(tx, storeId, { from, to: reportDate }) };
}

// Текст закупки под роль: стоимость — только владельцу. null — закупать нечего (пустых сообщений нет) или роль без доступа.
export function renderMorningBuy(args: { snapshot: BuySnapshot; role: Role; locale: Locale }): string | null {
  const { snapshot: s, role, locale } = args;
  if (role === "CASHIER" || s.forecast.items.length === 0) return null;
  return renderBuyList({
    forecast: s.forecast,
    locale,
    storeName: s.storeName,
    time: tashkentTime(new Date(s.generatedAt)),
    showCost: can({ id: "report", role }, "profit.view"),
  });
}
