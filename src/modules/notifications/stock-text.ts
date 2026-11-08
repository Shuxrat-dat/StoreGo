import { Prisma } from "@/generated/prisma/client";
import { formatMoney } from "@/lib/format";
import type { Locale } from "@/lib/i18n/config";
import { unitLabel } from "@/lib/i18n/messages";
import { notifyTranslate, type NotifyKey } from "@/lib/i18n/notify-messages";
import type { Forecast, ForecastItem } from "@/modules/inventory/forecast";
import { DIGEST_MAX_LINES, formatQty } from "./digest";

// Текст команды /ombor: что нужно купить. Чистая функция без базы и Telegram.
// Деньги (стоимость закупки) показываются только если showCost = true (владелец, как и прибыль).

const ICON: Record<ForecastItem["level"], string> = { out: "⛔", critical: "⚠️", soon: "🔸" };

export function renderBuyList(args: { forecast: Forecast; locale: Locale; storeName: string; time: string; showCost: boolean }): string {
  const { forecast, locale, storeName, time, showCost } = args;
  const t = (key: NotifyKey, vars?: Record<string, string | number>) => notifyTranslate(locale, key, vars);
  const money = (v: string) => formatMoney(v, t("report.currency"));

  const lines = [t("buy.title", { store: storeName, time })];
  if (!forecast.enough) lines.push(t("buy.nodata"));
  if (forecast.items.length === 0) {
    lines.push(t("buy.none"));
    return lines.join("\n");
  }

  for (const i of forecast.items.slice(0, DIGEST_MAX_LINES)) {
    let line = t("buy.line", { icon: ICON[i.level], name: i.name, qty: formatQty(i.suggest), unit: unitLabel(locale, i.unitCode) });
    if (i.level === "out") line += t("buy.out");
    else if (i.daysLeft !== null) {
      const whole = Math.floor(Number(i.daysLeft));
      line += whole < 1 ? t("buy.daysLess") : t("buy.days", { days: whole });
    }
    if (showCost) line += i.cost !== null ? t("buy.cost", { amount: money(i.cost) }) : t("buy.costUnknown");
    lines.push(line);
  }
  const hidden = forecast.items.length - DIGEST_MAX_LINES;
  if (hidden > 0) lines.push(t("buy.more", { count: hidden }));

  if (showCost) {
    // Итог считается по всем товарам списка, а не только по показанным.
    const known = forecast.items.filter((i) => i.cost !== null);
    const unknown = forecast.items.length - known.length;
    if (known.length > 0) {
      const sum = known.reduce((acc, i) => acc.plus(i.cost!), new Prisma.Decimal(0)).toFixed(2);
      lines.push(unknown > 0 ? t("buy.totalPartial", { amount: money(sum), count: unknown }) : t("buy.total", { amount: money(sum) }));
    }
  }
  return lines.join("\n");
}
