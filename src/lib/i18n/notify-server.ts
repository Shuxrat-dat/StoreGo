import { notifyTranslate, type NotifyKey } from "./notify-messages";
import { getLocale } from "./server";

// Для серверных компонентов: const { t, locale } = await getNotifyT();
export async function getNotifyT() {
  const locale = await getLocale();
  return {
    locale,
    t: (key: NotifyKey, vars?: Record<string, string | number>) => notifyTranslate(locale, key, vars),
  };
}
