import { shellTranslate, type ShellKey } from "./shell-messages";
import { getLocale } from "./server";

// Для серверных компонентов: const { t, locale } = await getShellT();
export async function getShellT() {
  const locale = await getLocale();
  return {
    locale,
    t: (key: ShellKey, vars?: Record<string, string | number>) => shellTranslate(locale, key, vars),
  };
}
