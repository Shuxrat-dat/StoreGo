import type { Locale } from "@/lib/i18n/config";
import { stockAlertTranslate } from "@/lib/i18n/stockalert-messages";
import { unitLabel } from "@/lib/i18n/messages";

// Текст ежедневного уведомления «мало на складе». Чистая функция: без базы и без Telegram.
// Закупочных цен в тексте нет; только название, остаток и минимум.
export const DIGEST_MAX_LINES = 30;

export type LowStockItem = { productId: string; name: string; unitCode: string; qty: string; minStock: string };

// "20.000" -> "20", "1.500" -> "1,5", "-3.000" -> "-3"
export function formatQty(qty: string): string {
  return qty.includes(".") ? qty.replace(/\.?0+$/, "").replace(".", ",") : qty;
}

export function formatLowStockDigest(args: { locale: Locale; storeName: string; date: string; items: LowStockItem[] }) {
  const { locale, storeName, date, items } = args;
  if (items.length === 0) return null;
  const t = (key: Parameters<typeof stockAlertTranslate>[1], vars?: Record<string, string | number>) => stockAlertTranslate(locale, key, vars);

  const shownItems = items.slice(0, DIGEST_MAX_LINES);
  const hidden = items.length - shownItems.length;
  const lines = [
    t("lowstock.header", { store: storeName, date }),
    ...shownItems.map((i) =>
      t("lowstock.line", { name: i.name, qty: formatQty(i.qty), unit: unitLabel(locale, i.unitCode), min: formatQty(i.minStock) }),
    ),
  ];
  if (hidden > 0) lines.push(t("lowstock.more", { count: hidden }));
  return { text: lines.join("\n"), shown: shownItems.length, hidden };
}
