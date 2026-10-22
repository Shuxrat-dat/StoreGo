import { staffTranslate, type StaffKey } from "./staff-messages";
import { getLocale } from "./server";

// Для серверных компонентов: const { t, locale } = await getStaffT();
export async function getStaffT() {
  const locale = await getLocale();
  return {
    locale,
    t: (key: StaffKey, vars?: Record<string, string | number>) => staffTranslate(locale, key, vars),
  };
}
