import { Prisma } from "@/generated/prisma/client";
import type { Locale } from "@/lib/i18n/config";
import { formatMoney } from "@/lib/format";
import { unitLabel } from "@/lib/i18n/messages";
import { notifyTranslate, type NotifyKey } from "@/lib/i18n/notify-messages";
import { stockAlertTranslate } from "@/lib/i18n/stockalert-messages";
import { can, type Role } from "@/lib/permissions";
import type { TenantTx } from "@/lib/tenant-context";
import { lowStockRows } from "@/modules/inventory/queries";
import { DIGEST_MAX_LINES, formatLowStockDigest, formatQty, type LowStockItem } from "./digest";
import { REPORT_TYPES, type ReportType } from "./settings";

const TZ = "Asia/Tashkent";

// Дата YYYY-MM-DD по Ташкенту.
export const tashkentDate = (d: Date): string => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(d);
export const tashkentTime = (d: Date): string => new Intl.DateTimeFormat("ru-RU", { timeZone: TZ, hour: "2-digit", minute: "2-digit" }).format(d);
export const displayDate = (isoDate: string): string => isoDate.split("-").reverse().join(".");

// Снимок отчёта за период (день или неделя). Для роли без права на деньги и себестоимость данные при показе отбрасываются:
// кладовщику — только «мало», администратору — без прибыли. Снимок наружу через API не отдаётся.
export type TopProduct = { productId: string; name: string; unitCode: string; qty: string; amount: string };
export type CashierRow = { userId: string; name: string; salesCount: number; revenue: string; refunds: string };
// Деньги в кассе на закрытии (D51): ожидалось = открытие + наличные продажи − наличные возвраты, пересчитано кассиром.
// В старых снимках смены этих полей нет.
// open — смена ещё идёт (команда /smena): closedAt тогда время снимка, а не закрытия.
export type ShiftInfo = { id: string; openedAt: string; closedAt: string; cashier: string; open?: true; expectedCash?: string; countedCash?: string };

// Товары без движения: всего, самые «тяжёлые» по деньгам (до DORMANT_SHOWN), сумма остатков по средней себестоимости
// и число товаров без известной себестоимости (в сумму не входят).
export type DormantInfo = {
  count: number;
  items: { productId: string; name: string; unitCode: string; qty: string }[];
  frozen: string;
  frozenUnknown: number;
};

export type DailyReportSnapshot = {
  version: 1 | 2;
  storeName: string;
  // Последний день периода; для недельного отчёта период — periodStart…reportDate.
  reportDate: string;
  periodStart?: string;
  // Отчёт смены (D50): цифры только этой смены (продажи и возвраты, оформленные в ней), время по Ташкенту в заголовке.
  shift?: ShiftInfo;
  generatedAt: string;
  salesCount: number;
  revenue: string;
  cash: string;
  card: string;
  // Оплата монетами клиентов (K2a), за вычетом возвращённых монет. Поля нет, если за период монетами не платили и не возвращали;
  // в старых снимках его тоже нет. Выручка = наличные + карта + монеты.
  coins?: string;
  // Возвраты за период (по дате возврата): выручка, наличные и карта уже уменьшены на них.
  refundsCount?: number;
  refundsTotal?: string;
  // Лучшие товары по сумме за период, за вычетом возвратов (до TOP_LIMIT).
  topProducts?: TopProduct[];
  // Продажи и возвраты по кассирам (до CASHIERS_LIMIT).
  cashiers?: CashierRow[];
  // Прибыль по себестоимости на момент продажи (выручка минус себестоимость проданного, возвраты вычтены).
  // Есть только если по всем проданным и возвращённым позициям периода себестоимость известна (> 0); иначе поля нет.
  profit?: string;
  // Утренняя сводка: тот же день недели неделей раньше (для сравнения). Есть только в снимках вида MORNING.
  prevWeek?: { date: string; salesCount: number; revenue: string };
  // Утренняя сводка: топ-5 товаров по прибыли за день (без товаров с неизвестной себестоимостью) и товары без движения 30+ дней.
  topProfit?: { productId: string; name: string; unitCode: string; qty: string; profit: string }[];
  dormant?: DormantInfo;
  // Утренняя сводка (H4, D95): кому из поставщиков платить сегодня и кто просрочен. Нет поля — платить некому.
  supplierDue?: { supplierId: string; name: string; amount: string; dueDate: string; overdue: boolean }[];
  lowStock: LowStockItem[];
};

export const TOP_LIMIT = 5;
export const CASHIERS_LIMIT = 10;

// Продажи магазина за период [periodStart; reportDate] по Ташкенту, оплаты наличными и картой, за вычетом возвратов периода,
// топ товаров, кассиры и прибыль (если себестоимость известна). Без periodStart — один день reportDate.
// С shift — только продажи и возвраты этой смены (возврат относится к смене, в которой оформлен); «мало» — на момент снимка.
export async function buildSnapshot(
  tx: TenantTx,
  args: {
    storeId: string;
    storeName: string;
    reportDate: string;
    periodStart?: string;
    shift?: { id: string; openedAt: Date; closedAt: Date; cashier: string; open?: boolean; expectedCash?: Prisma.Decimal | null; countedCash?: Prisma.Decimal | null };
    now?: Date;
  },
): Promise<DailyReportSnapshot> {
  const { storeId, storeName, reportDate, shift } = args;
  const from = args.periodStart ?? reportDate;
  const saleWhere = shift
    ? Prisma.sql`s.store_id = ${storeId}::uuid AND s.shift_id = ${shift.id}::uuid`
    : Prisma.sql`s.store_id = ${storeId}::uuid AND (s.created_at AT TIME ZONE 'Asia/Tashkent')::date BETWEEN ${from}::date AND ${reportDate}::date`;
  const refundWhere = shift
    ? Prisma.sql`r.store_id = ${storeId}::uuid AND r.shift_id = ${shift.id}::uuid`
    : Prisma.sql`r.store_id = ${storeId}::uuid AND (r.created_at AT TIME ZONE 'Asia/Tashkent')::date BETWEEN ${from}::date AND ${reportDate}::date`;

  const totals = await tx.$queryRaw<{ cnt: bigint; total: Prisma.Decimal }[]>`
    SELECT count(*) AS cnt, COALESCE(sum(s.total), 0) AS total FROM sales s WHERE ${saleWhere}`;
  const pays = await tx.$queryRaw<{ method: string; amount: Prisma.Decimal }[]>`
    SELECT p.method::text AS method, COALESCE(sum(p.amount), 0) AS amount
    FROM payments p JOIN sales s ON s.id = p.sale_id WHERE ${saleWhere} GROUP BY p.method`;
  const refundTotals = await tx.$queryRaw<{ cnt: bigint; total: Prisma.Decimal }[]>`
    SELECT count(*) AS cnt, COALESCE(sum(r.total), 0) AS total FROM refunds r WHERE ${refundWhere}`;
  const refundPays = await tx.$queryRaw<{ method: string; amount: Prisma.Decimal }[]>`
    SELECT p.method::text AS method, COALESCE(sum(p.amount), 0) AS amount
    FROM refund_payments p JOIN refunds r ON r.id = p.refund_id WHERE ${refundWhere} GROUP BY p.method`;

  const soldItems = await tx.$queryRaw<{ pid: string; name: string; unit_code: string; qty: Prisma.Decimal; amount: Prisma.Decimal }[]>`
    SELECT si.product_id AS pid, p.name, un.code AS unit_code, sum(si.qty * si.unit_qty) AS qty, sum(si.line_total) AS amount
    FROM sale_items si
    JOIN sales s ON s.id = si.sale_id
    JOIN products p ON p.id = si.product_id
    JOIN units un ON un.id = p.unit_id
    WHERE ${saleWhere}
    GROUP BY si.product_id, p.name, un.code`;
  const returnedItems = await tx.$queryRaw<{ pid: string; qty: Prisma.Decimal; amount: Prisma.Decimal }[]>`
    SELECT ri.product_id AS pid, sum(ri.qty * ri.unit_qty) AS qty, sum(ri.line_total) AS amount
    FROM refund_items ri JOIN refunds r ON r.id = ri.refund_id WHERE ${refundWhere} GROUP BY ri.product_id`;
  const cashierSales = await tx.$queryRaw<{ uid: string; name: string; cnt: bigint; total: Prisma.Decimal }[]>`
    SELECT s.created_by AS uid, u.full_name AS name, count(*) AS cnt, sum(s.total) AS total
    FROM sales s JOIN users u ON u.id = s.created_by WHERE ${saleWhere} GROUP BY s.created_by, u.full_name`;
  const cashierRefunds = await tx.$queryRaw<{ uid: string; name: string; total: Prisma.Decimal }[]>`
    SELECT r.created_by AS uid, u.full_name AS name, sum(r.total) AS total
    FROM refunds r JOIN users u ON u.id = r.created_by WHERE ${refundWhere} GROUP BY r.created_by, u.full_name`;
  const soldCost = await tx.$queryRaw<{ rev: Prisma.Decimal; cost: Prisma.Decimal; lines: bigint; unknown: bigint }[]>`
    SELECT COALESCE(sum(si.line_total), 0) AS rev, COALESCE(sum(si.qty * si.cost_at_sale), 0) AS cost,
           count(*) AS lines, count(*) FILTER (WHERE si.cost_at_sale <= 0) AS unknown
    FROM sale_items si JOIN sales s ON s.id = si.sale_id WHERE ${saleWhere}`;
  const returnedCost = await tx.$queryRaw<{ rev: Prisma.Decimal; cost: Prisma.Decimal; unknown: bigint }[]>`
    SELECT COALESCE(sum(ri.line_total), 0) AS rev, COALESCE(sum(ri.qty * ri.cost_at_sale), 0) AS cost,
           count(*) FILTER (WHERE ri.cost_at_sale <= 0) AS unknown
    FROM refund_items ri JOIN refunds r ON r.id = ri.refund_id WHERE ${refundWhere}`;

  const zero = new Prisma.Decimal(0);
  const paidBy = (rows: { method: string; amount: Prisma.Decimal }[], method: string) => rows.find((r) => r.method === method)?.amount ?? zero;
  const refundsTotal = refundTotals[0]?.total ?? zero;
  const refundsCount = Number(refundTotals[0]?.cnt ?? 0);
  const salesCount = Number(totals[0]?.cnt ?? 0);

  const returnedBy = new Map(returnedItems.map((r) => [r.pid, r]));
  const topProducts: TopProduct[] = soldItems
    .map((i) => {
      const back = returnedBy.get(i.pid);
      return { productId: i.pid, name: i.name, unitCode: i.unit_code, qty: i.qty.minus(back?.qty ?? zero), amount: i.amount.minus(back?.amount ?? zero) };
    })
    .filter((i) => i.amount.gt(0))
    .sort((a, b) => b.amount.comparedTo(a.amount) || a.name.localeCompare(b.name))
    .slice(0, TOP_LIMIT)
    .map((i) => ({ productId: i.productId, name: i.name, unitCode: i.unitCode, qty: i.qty.toFixed(3), amount: i.amount.toFixed(2) }));

  const byCashier = new Map<string, { name: string; salesCount: number; revenue: Prisma.Decimal; refunds: Prisma.Decimal }>();
  for (const c of cashierSales) byCashier.set(c.uid, { name: c.name, salesCount: Number(c.cnt), revenue: c.total, refunds: zero });
  for (const c of cashierRefunds) {
    const row = byCashier.get(c.uid) ?? { name: c.name, salesCount: 0, revenue: zero, refunds: zero };
    byCashier.set(c.uid, { ...row, refunds: c.total });
  }
  const cashiers: CashierRow[] = [...byCashier.entries()]
    .sort((a, b) => b[1].revenue.comparedTo(a[1].revenue) || a[1].name.localeCompare(b[1].name))
    .slice(0, CASHIERS_LIMIT)
    .map(([userId, c]) => ({ userId, name: c.name, salesCount: c.salesCount, revenue: c.revenue.toFixed(2), refunds: c.refunds.toFixed(2) }));

  const sold = soldCost[0];
  const back = returnedCost[0];
  const costKnown = sold !== undefined && Number(sold.lines) > 0 && Number(sold.unknown) === 0 && Number(back?.unknown ?? 0) === 0;
  const profit = costKnown ? sold.rev.minus(sold.cost).minus((back?.rev ?? zero).minus(back?.cost ?? zero)).toFixed(2) : undefined;

  const low = await lowStockRows(tx, storeId);
  return {
    version: 2,
    storeName,
    reportDate,
    ...(args.periodStart && args.periodStart !== reportDate ? { periodStart: args.periodStart } : {}),
    ...(shift
      ? {
          shift: {
            id: shift.id,
            openedAt: shift.openedAt.toISOString(),
            closedAt: shift.closedAt.toISOString(),
            cashier: shift.cashier,
            ...(shift.open ? { open: true as const } : {}),
            ...(shift.expectedCash && shift.countedCash ? { expectedCash: shift.expectedCash.toFixed(2), countedCash: shift.countedCash.toFixed(2) } : {}),
          },
        }
      : {}),
    generatedAt: (args.now ?? new Date()).toISOString(),
    salesCount,
    revenue: (totals[0]?.total ?? zero).minus(refundsTotal).toFixed(2),
    cash: paidBy(pays, "CASH").minus(paidBy(refundPays, "CASH")).toFixed(2),
    card: paidBy(pays, "CARD").minus(paidBy(refundPays, "CARD")).toFixed(2),
    ...(pays.some((p) => p.method === "COINS") || refundPays.some((p) => p.method === "COINS")
      ? { coins: paidBy(pays, "COINS").minus(paidBy(refundPays, "COINS")).toFixed(2) }
      : {}),
    ...(refundsCount > 0 ? { refundsCount, refundsTotal: refundsTotal.toFixed(2) } : {}),
    topProducts,
    cashiers,
    ...(profit !== undefined ? { profit } : {}),
    lowStock: low.map((r) => ({
      productId: r.id,
      name: r.name,
      unitCode: r.unit_code,
      qty: r.qty.toFixed(3),
      minStock: r.min_stock.toFixed(3),
    })),
  };
}

// Текст сообщения под роль получателя. Деньги видят только те, у кого есть revenue.view (владелец, администратор);
// остальным (кладовщик) уходит только список «мало товара». Прибыль — только с profit.view (владелец). null — отправлять нечего.
// types — блоки, выбранные получателем (по умолчанию все); для кладовщика деньги недоступны при любом выборе.
export function renderReportForRole(args: { snapshot: DailyReportSnapshot; role: Role; locale: Locale; types?: readonly ReportType[] }): string | null {
  const { snapshot: s, role, locale } = args;
  const types = args.types ?? REPORT_TYPES;
  const t = (key: NotifyKey, vars?: Record<string, string | number>) => notifyTranslate(locale, key, vars);
  const date = displayDate(s.reportDate);
  const actor = { id: "report", role };

  if (!can(actor, "revenue.view")) {
    if (!types.includes("low_stock")) return null;
    return formatLowStockDigest({ locale, storeName: s.storeName, date, items: s.lowStock })?.text ?? null;
  }

  const money = (v: string) => formatMoney(v, t("report.currency"));
  const time = tashkentTime(new Date(s.generatedAt));
  const header = s.shift?.open
    ? t("report.headerShiftOpen", { from: tashkentTime(new Date(s.shift.openedAt)), store: s.storeName, cashier: s.shift.cashier, time })
    : s.shift
    ? t("report.headerShift", {
        date,
        from: tashkentTime(new Date(s.shift.openedAt)),
        to: tashkentTime(new Date(s.shift.closedAt)),
        store: s.storeName,
        cashier: s.shift.cashier,
      })
    : s.periodStart
      ? t("report.headerPeriod", { from: displayDate(s.periodStart), to: date, store: s.storeName, time })
      : t("report.header", { date, store: s.storeName, time });
  const lines = [header];
  if (types.includes("sales")) {
    lines.push(t("report.sales", { count: s.salesCount }), t("report.revenue", { amount: money(s.revenue) }));
  }
  if (types.includes("payments")) {
    lines.push(t("report.cash", { amount: money(s.cash) }), t("report.card", { amount: money(s.card) }));
    if (s.coins !== undefined) lines.push(t("report.coins", { amount: money(s.coins) }));
    if (s.shift?.expectedCash !== undefined && s.shift.countedCash !== undefined) {
      const diff = new Prisma.Decimal(s.shift.countedCash).minus(s.shift.expectedCash);
      // Знак разницы явно: «−» недостача, «+» излишек.
      const sign = diff.isNegative() ? "−" : diff.isZero() ? "" : "+";
      lines.push(
        t("report.drawer", { expected: money(s.shift.expectedCash), counted: money(s.shift.countedCash), diff: sign + money(diff.abs().toFixed(2)) }),
      );
    }
  }
  if (types.includes("refunds") && s.refundsCount) {
    lines.push(t("report.refunds", { count: s.refundsCount, amount: money(s.refundsTotal ?? "0.00") }));
  }
  if (types.includes("profit") && s.profit !== undefined && can(actor, "profit.view")) {
    lines.push(t("report.profit", { amount: money(s.profit) }));
  }
  if (types.includes("top_products") && s.topProducts && s.topProducts.length > 0) {
    lines.push(t("report.top.title"));
    s.topProducts.forEach((p, i) =>
      lines.push(t("report.top.line", { n: i + 1, name: p.name, qty: formatQty(p.qty), unit: unitLabel(locale, p.unitCode), amount: money(p.amount) })),
    );
  }
  if (types.includes("cashiers") && s.cashiers && s.cashiers.length > 0) {
    lines.push(t("report.cashiers.title"));
    for (const c of s.cashiers) {
      const refunds = Number(c.refunds) > 0 ? t("report.cashier.refunds", { amount: money(c.refunds) }) : "";
      lines.push(t("report.cashier.line", { name: c.name, count: c.salesCount, amount: money(c.revenue) }) + refunds);
    }
  }
  if (types.includes("low_stock")) {
    if (s.lowStock.length === 0) {
      lines.push(t("report.lowNone"));
    } else {
      lines.push(t("report.lowTitle", { count: s.lowStock.length }));
      for (const i of s.lowStock.slice(0, DIGEST_MAX_LINES)) {
        lines.push(
          stockAlertTranslate(locale, "lowstock.line", { name: i.name, qty: formatQty(i.qty), unit: unitLabel(locale, i.unitCode), min: formatQty(i.minStock) }),
        );
      }
      const hidden = s.lowStock.length - DIGEST_MAX_LINES;
      if (hidden > 0) lines.push(stockAlertTranslate(locale, "lowstock.more", { count: hidden }));
    }
  }
  // Выбраны блоки, по которым за период ничего нет (например, только «Возвраты»): не отправлять один заголовок.
  if (lines.length === 1) lines.push(types.length === 1 && types[0] === "refunds" ? t("report.refundsNone") : t("report.empty"));
  return lines.join("\n");
}
