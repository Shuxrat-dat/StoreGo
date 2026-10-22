"use client";

import { usePathname } from "next/navigation";
import { LanguageSwitcher } from "@/components/language-switcher";

// Переключатель языка над страницами вне кабинета (вход, регистрация, админка продукта).
// В кабинете (/app) язык переключается в панели слева.
export function LanguageBar() {
  const pathname = usePathname();
  if (pathname.startsWith("/app")) return null;
  return (
    <div className="flex justify-end px-4 pt-3">
      <LanguageSwitcher />
    </div>
  );
}
