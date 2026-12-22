import { reportsTranslate, type ReportsKey } from "./reports-messages";
import { getLocale } from "./server";

// Для серверных компонентов: const { t, locale } = await getReportsT();
export async function getReportsT() {
  const locale = await getLocale();
  return {
    locale,
    t: (key: ReportsKey, vars?: Record<string, string | number>) => reportsTranslate(locale, key, vars),
  };
}
