"use client";

import { usePathname } from "next/navigation";
import { LanguageSwitcher } from "@/components/language-switcher";

// Переключатель языка над страницами вне кабинета (вход, регистрация, админка продукта).
// В кабинете (/app) и кассе (/pos) язык переключается в их собственных панелях.
export function LanguageBar() {
  const pathname = usePathname();
  if (pathname.startsWith("/app") || pathname.startsWith("/pos")) return null;
  return (
    <div className="flex justify-end px-4 pt-3">
      <LanguageSwitcher />
    </div>
  );
}
