import { auditTranslate, type AuditKey } from "./audit-messages";
import { getLocale } from "./server";

// Для серверных компонентов: const { t, locale } = await getAuditT();
export async function getAuditT() {
  const locale = await getLocale();
  return {
    locale,
    t: (key: AuditKey, vars?: Record<string, string | number>) => auditTranslate(locale, key, vars),
  };
}
