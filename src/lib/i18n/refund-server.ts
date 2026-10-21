import { refundTranslate, type RefundKey } from "./refund-messages";
import { getLocale } from "./server";

// Для серверных компонентов: const { t, locale } = await getRefundT();
export async function getRefundT() {
  const locale = await getLocale();
  return {
    locale,
    t: (key: RefundKey, vars?: Record<string, string | number>) => refundTranslate(locale, key, vars),
  };
}
