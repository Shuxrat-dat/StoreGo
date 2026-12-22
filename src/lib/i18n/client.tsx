"use client";

import { createContext, useCallback, useContext, type ReactNode } from "react";
import type { Locale } from "./config";
import { translate, unitLabel, type MessageKey } from "./messages";

const LocaleContext = createContext<Locale>("ru");

export function LocaleProvider({ locale, children }: { locale: Locale; children: ReactNode }) {
  return <LocaleContext.Provider value={locale}>{children}</LocaleContext.Provider>;
}

// Для клиентских компонентов: const { t, locale } = useT();
export function useT() {
  const locale = useContext(LocaleContext);
  const t = useCallback(
    (key: MessageKey, vars?: Record<string, string | number>) => translate(locale, key, vars),
    [locale],
  );
  const unit = useCallback((code: string) => unitLabel(locale, code), [locale]);
  return { locale, t, unit };
}
