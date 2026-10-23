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
const tashkentTime = (d: Date): string => new Intl.DateTimeFormat("ru-RU", { timeZone: TZ, hour: "2-digit", minute: "2-digit" }).format(d);
const displayDate = (isoDate: string): string => isoDate.split("-").reverse().join(".");

// Снимок отчёта. Здесь нет закупочных цен, себестоимости и прибыли — только выручка, оплаты и «мало».
export type DailyReportSnapshot = {
  version: 1;
  storeName: string;
  reportDate: string;
  generatedAt: string;
  salesCount: number;
  revenue: string;
  cash: string;
  card: string;
  // Возвраты за дату (по дате возврата): выручка, наличные и карта уже уменьшены на них.
  refundsCount?: number;
  refundsTotal?: string;
  lowStock: LowStockItem[];
};

// Продажи магазина за дату (по Ташкенту) и оплаты наличными и картой, за вычетом возвратов этой даты.
export async function buildSnapshot(
  tx: TenantTx,
  args: { storeId: string; storeName: string; reportDate: string; now?: Date },
): Promise<DailyReportSnapshot> {
  const { storeId, storeName, reportDate } = args;
  const totals = await tx.$queryRaw<{ cnt: bigint; total: Prisma.Decimal }[]>`
    SELECT count(*) AS cnt, COALESCE(sum(total), 0) AS total
    FROM sales
    WHERE store_id = ${storeId}::uuid AND (created_at AT TIME ZONE 'Asia/Tashkent')::date = ${reportDate}::date`;
  const pays = await tx.$queryRaw<{ method: string; amount: Prisma.Decimal }[]>`
    SELECT p.method::text AS method, COALESCE(sum(p.amount), 0) AS amount
    FROM payments p JOIN sales s ON s.id = p.sale_id
    WHERE s.store_id = ${storeId}::uuid AND (s.created_at AT TIME ZONE 'Asia/Tashkent')::date = ${reportDate}::date
    GROUP BY p.method`;
  const refundTotals = await tx.$queryRaw<{ cnt: bigint; total: Prisma.Decimal }[]>`
    SELECT count(*) AS cnt, COALESCE(sum(total), 0) AS total
    FROM refunds
    WHERE store_id = ${storeId}::uuid AND (created_at AT TIME ZONE 'Asia/Tashkent')::date = ${reportDate}::date`;
  const refundPays = await tx.$queryRaw<{ method: string; amount: Prisma.Decimal }[]>`
    SELECT p.method::text AS method, COALESCE(sum(p.amount), 0) AS amount
    FROM refund_payments p JOIN refunds r ON r.id = p.refund_id
    WHERE r.store_id = ${storeId}::uuid AND (r.created_at AT TIME ZONE 'Asia/Tashkent')::date = ${reportDate}::date
    GROUP BY p.method`;
  const zero = new Prisma.Decimal(0);
  const paidBy = (rows: { method: string; amount: Prisma.Decimal }[], method: string) => rows.find((r) => r.method === method)?.amount ?? zero;
  const refundsTotal = refundTotals[0]?.total ?? zero;
  const refundsCount = Number(refundTotals[0]?.cnt ?? 0);
  const low = await lowStockRows(tx, storeId);
  return {
    version: 1,
    storeName,
    reportDate,
    generatedAt: (args.now ?? new Date()).toISOString(),
    salesCount: Number(totals[0]?.cnt ?? 0),
    revenue: (totals[0]?.total ?? zero).minus(refundsTotal).toFixed(2),
    cash: paidBy(pays, "CASH").minus(paidBy(refundPays, "CASH")).toFixed(2),
    card: paidBy(pays, "CARD").minus(paidBy(refundPays, "CARD")).toFixed(2),
    ...(refundsCount > 0 ? { refundsCount, refundsTotal: refundsTotal.toFixed(2) } : {}),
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
// остальным (кладовщик) уходит только список «мало товара». null — отправлять нечего.
// types — блоки, выбранные получателем (по умолчанию все); для кладовщика деньги недоступны при любом выборе.
export function renderReportForRole(args: { snapshot: DailyReportSnapshot; role: Role; locale: Locale; types?: readonly ReportType[] }): string | null {
  const { snapshot: s, role, locale } = args;
  const types = args.types ?? REPORT_TYPES;
  const t = (key: NotifyKey, vars?: Record<string, string | number>) => notifyTranslate(locale, key, vars);
  const date = displayDate(s.reportDate);

  if (!can({ id: "report", role }, "revenue.view")) {
    if (!types.includes("low_stock")) return null;
    return formatLowStockDigest({ locale, storeName: s.storeName, date, items: s.lowStock })?.text ?? null;
  }

  const money = (v: string) => formatMoney(v, t("report.currency"));
  const lines = [t("report.header", { date, store: s.storeName, time: tashkentTime(new Date(s.generatedAt)) })];
  if (types.includes("sales")) {
    lines.push(t("report.sales", { count: s.salesCount }), t("report.revenue", { amount: money(s.revenue) }));
  }
  if (types.includes("payments")) {
    lines.push(t("report.cash", { amount: money(s.cash) }), t("report.card", { amount: money(s.card) }));
  }
  if (types.includes("refunds")) {
    if (s.refundsCount) lines.push(t("report.refunds", { count: s.refundsCount, amount: money(s.refundsTotal ?? "0.00") }));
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
  // Выбраны только «Возвраты», а их сегодня не было: отчёт не должен состоять из одного заголовка.
  if (lines.length === 1) lines.push(t("report.refundsNone"));
  return lines.join("\n");
}
