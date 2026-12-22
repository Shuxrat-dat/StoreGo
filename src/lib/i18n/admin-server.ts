import { adminTranslate, type AdminKey } from "./admin-messages";
import { getLocale } from "./server";

// Для серверных компонентов админки: const { t, locale } = await getAdminT();
export async function getAdminT() {
  const locale = await getLocale();
  return {
    locale,
    t: (key: AdminKey, vars?: Record<string, string | number>) => adminTranslate(locale, key, vars),
  };
}
