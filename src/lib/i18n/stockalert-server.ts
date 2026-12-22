import { stockAlertTranslate, type StockAlertKey } from "./stockalert-messages";
import { getLocale } from "./server";

// Для серверных компонентов: const { t, locale } = await getStockAlertT();
export async function getStockAlertT() {
  const locale = await getLocale();
  return {
    locale,
    t: (key: StockAlertKey, vars?: Record<string, string | number>) => stockAlertTranslate(locale, key, vars),
  };
}
