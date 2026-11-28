import { getLocale } from "./server";
import { stocktakeTranslate, type StocktakeKey } from "./stocktake-messages";

// Для серверных компонентов: const { t, locale } = await getStocktakeT();
export async function getStocktakeT() {
  const locale = await getLocale();
  return { locale, t: (key: StocktakeKey, vars?: Record<string, string | number>) => stocktakeTranslate(locale, key, vars) };
}
