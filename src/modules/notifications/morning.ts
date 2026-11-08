import { Prisma } from "@/generated/prisma/client";
import { formatMoney } from "@/lib/format";
import type { Locale } from "@/lib/i18n/config";
import { notifyTranslate, type NotifyKey } from "@/lib/i18n/notify-messages";
import { can, type Role } from "@/lib/permissions";
import type { TenantTx } from "@/lib/tenant-context";
import { buildSnapshot, displayDate, type DailyReportSnapshot } from "./report";

// Утренняя сводка (09:00 по Ташкенту): итоги вчерашнего дня и сравнение с тем же днём прошлой недели.
// Снимок вида MORNING общий для получателей магазина; что показать, решается при отправке по роли получателя.

// Снимок вчерашнего дня плюс выручка и число чеков того же дня недели неделей раньше (prevDate).
export async function buildMorningSnapshot(
  tx: TenantTx,
  args: { storeId: string; storeName: string; reportDate: string; prevDate: string; now?: Date },
): Promise<DailyReportSnapshot> {
  const { storeId, storeName, reportDate, prevDate, now } = args;
  const day = await buildSnapshot(tx, { storeId, storeName, reportDate, now });
  const prev = await buildSnapshot(tx, { storeId, storeName, reportDate: prevDate, now });
  return { ...day, prevWeek: { date: prevDate, salesCount: prev.salesCount, revenue: prev.revenue } };
}

const D = (v: string | number | Prisma.Decimal) => new Prisma.Decimal(v);

// Текст сводки под роль. Деньги — только с revenue.view (владелец, администратор), прибыль и маржа — только с profit.view (владелец).
// null — отправлять нечего: роль без права на деньги или за вчера не было ни продаж, ни возвратов (пустых сообщений нет).
export function renderMorningForRole(args: { snapshot: DailyReportSnapshot; role: Role; locale: Locale }): string | null {
  const { snapshot: s, role, locale } = args;
  const actor = { id: "report", role };
  if (!can(actor, "revenue.view")) return null;
  if (s.salesCount === 0 && !s.refundsCount) return null;

  const t = (key: NotifyKey, vars?: Record<string, string | number>) => notifyTranslate(locale, key, vars);
  const money = (v: string) => formatMoney(v, t("report.currency"));
  const revenue = D(s.revenue);

  const lines = [t("morning.header", { date: displayDate(s.reportDate), store: s.storeName }), t("report.revenue", { amount: money(s.revenue) })];
  // Средний чек = выручка (за вычетом возвратов) / число чеков.
  if (s.salesCount > 0) lines.push(t("morning.checks", { count: s.salesCount, avg: money(revenue.div(s.salesCount).toDecimalPlaces(2).toFixed(2)) }));

  const prev = s.prevWeek;
  if (prev && D(prev.revenue).gt(0)) {
    const pct = revenue.minus(prev.revenue).div(prev.revenue).mul(100).round().toNumber();
    const sign = pct > 0 ? "+" : pct < 0 ? "−" : "";
    lines.push(t("morning.vsWeek", { date: displayDate(prev.date), pct: `${sign}${Math.abs(pct)}`, amount: money(prev.revenue) }));
  }

  if (s.profit !== undefined && can(actor, "profit.view")) {
    lines.push(
      revenue.gt(0)
        ? t("morning.profit", { amount: money(s.profit), margin: D(s.profit).div(revenue).mul(100).toDecimalPlaces(1).toString().replace(".", ",") })
        : t("report.profit", { amount: money(s.profit) }),
    );
  }

  lines.push(t("report.cash", { amount: money(s.cash) }), t("report.card", { amount: money(s.card) }));
  if (s.coins !== undefined) lines.push(t("report.coins", { amount: money(s.coins) }));
  if (s.refundsCount) lines.push(t("report.refunds", { count: s.refundsCount, amount: money(s.refundsTotal ?? "0.00") }));
  return lines.join("\n");
}
