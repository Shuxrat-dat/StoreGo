"use client";

import { Globe, Lock, LogOut, Menu, Store, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, useTransition, type ReactNode } from "react";
import { postAuth } from "@/components/auth/api";
import { StoreGoLogo } from "@/components/brand/storego-logo";
import { LOCALES, type Locale } from "@/lib/i18n/config";
import { setLocale } from "@/lib/i18n/actions";
import { shellTranslate, type ShellKey } from "@/lib/i18n/shell-messages";
import { isActive, NAV_GROUPS, type NavItem } from "./nav";
import { NAV_ICONS } from "./nav-icons";

const LANG_LABEL: Record<Locale, string> = { ru: "RU", "uz-Latn": "UZ" };

export function OfficeShell({
  locale,
  items,
  userName,
  roleLabel,
  storeName,
  children,
}: {
  locale: Locale;
  items: NavItem[];
  userName: string;
  roleLabel: string;
  storeName: string;
  children: ReactNode;
}) {
  const t = (key: ShellKey, vars?: Record<string, string | number>) => shellTranslate(locale, key, vars);
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [langPending, startLang] = useTransition();
  const [logoutPending, setLogoutPending] = useState(false);

  function chooseLocale(next: Locale) {
    startLang(async () => {
      await setLocale(next);
      router.refresh();
    });
  }

  async function logout() {
    setLogoutPending(true);
    await postAuth("logout", {});
    router.replace("/login");
    router.refresh();
  }

  const sidebar = (onNavigate?: () => void) => (
    <div className="flex h-full flex-col">
      <div className="px-5 pb-3 pt-6">
        <StoreGoLogo dark />
        <p className="mt-1.5 text-xs text-pos-nav-ink/70">{t("brand.tagline")}</p>
      </div>

      <div className="mx-3 flex items-center gap-3 rounded-xl bg-white/5 p-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-white/10 text-white">
          <Store className="size-5" aria-hidden />
        </span>
        <span className="min-w-0">
          <span className="block text-[11px] uppercase tracking-wider text-pos-nav-ink/60">{t("store.label")}</span>
          <span className="block truncate text-sm font-semibold text-white">{storeName}</span>
        </span>
      </div>

      <nav className="mt-2 flex-1 overflow-y-auto px-3 pb-3" aria-label="StoreGo">
        {NAV_GROUPS.map((group) => {
          const groupItems = items.filter((i) => i.group === group);
          if (groupItems.length === 0) return null;
          return (
            <div key={group} className="mt-4">
              <div className="mb-1.5 px-3 text-[11px] font-semibold uppercase tracking-wider text-pos-nav-ink/50">{t(`group.${group}`)}</div>
              <ul className="flex flex-col gap-1">
                {groupItems.map((item) => {
                  const Icon = NAV_ICONS[item.key];
                  const active = isActive(pathname, item);
                  return (
                    <li key={item.key}>
                      <Link
                        href={item.href}
                        onClick={onNavigate}
                        aria-current={active ? "page" : undefined}
                        className={`flex h-11 items-center gap-3 rounded-xl px-3 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${
                          active ? "bg-pos-primary text-white shadow-sm" : "hover:bg-white/10 hover:text-white"
                        }`}
                      >
                        <Icon className="size-[18px] shrink-0" aria-hidden />
                        <span className="truncate">{t(`nav.${item.key}`)}</span>
                        {item.locked && (
                          <span className="ml-auto flex shrink-0 items-center gap-1 rounded-full bg-white/10 px-2 py-0.5 text-[11px] font-semibold text-pos-nav-ink">
                            <Lock className="size-3" aria-hidden />
                            {t("plan.locked", { plan: item.locked })}
                          </span>
                        )}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </nav>

      <div className="border-t border-white/10 p-3">
        <div className="mb-3 flex items-center gap-3 rounded-xl bg-white/5 p-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#4d8dff] to-pos-primary text-sm font-bold text-white">
            {userName.trim().charAt(0).toUpperCase()}
          </span>
          <span className="min-w-0">
            <span className="block text-[11px] uppercase tracking-wider text-pos-nav-ink/60">{t("profile.title")}</span>
            <span className="block truncate text-sm font-semibold text-white">{userName}</span>
            <span className="block truncate text-xs text-pos-nav-ink/80">{roleLabel}</span>
          </span>
        </div>
        <div className="flex items-center gap-2">
          <div role="group" aria-label="Language" className="flex flex-1 items-center gap-1 rounded-xl bg-white/5 p-1">
            <Globe className="ml-2 size-4 shrink-0 text-pos-nav-ink/70" aria-hidden />
            {LOCALES.map((l) => (
              <button
                key={l}
                type="button"
                disabled={langPending}
                aria-pressed={l === locale}
                onClick={() => chooseLocale(l)}
                className={`h-9 flex-1 rounded-lg text-xs font-semibold transition-colors ${
                  l === locale ? "bg-white text-pos-nav" : "text-pos-nav-ink hover:bg-white/10 hover:text-white"
                }`}
              >
                {LANG_LABEL[l]}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={logout}
            disabled={logoutPending}
            aria-label={t("logout")}
            title={t("logout")}
            className="flex size-11 shrink-0 items-center justify-center rounded-xl text-red-300 transition-colors hover:bg-white/10 disabled:opacity-60"
          >
            <LogOut className="size-[18px]" aria-hidden />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-pos-canvas">
      <aside className="sticky top-0 hidden h-screen w-[268px] shrink-0 bg-pos-nav text-pos-nav-ink lg:block">{sidebar()}</aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between bg-pos-nav px-4 lg:hidden">
          <StoreGoLogo dark />
          <button
            type="button"
            aria-label={t("menu.open")}
            onClick={() => setOpen(true)}
            className="flex size-11 items-center justify-center rounded-xl text-white hover:bg-white/10"
          >
            <Menu className="size-6" aria-hidden />
          </button>
        </header>

        {open && (
          <div className="fixed inset-0 z-40 lg:hidden">
            <button type="button" aria-label={t("menu.close")} onClick={() => setOpen(false)} className="absolute inset-0 bg-black/50" />
            <aside className="relative h-full w-[290px] max-w-[88vw] bg-pos-nav text-pos-nav-ink shadow-xl">
              <button
                type="button"
                aria-label={t("menu.close")}
                onClick={() => setOpen(false)}
                className="absolute right-2 top-3 z-10 flex size-11 items-center justify-center rounded-xl text-white hover:bg-white/10"
              >
                <X className="size-5" aria-hidden />
              </button>
              {sidebar(() => setOpen(false))}
            </aside>
          </div>
        )}

        <div className="flex flex-1 flex-col p-3 lg:p-6">
          <div className="flex flex-1 flex-col rounded-2xl border border-pos-line bg-white shadow-pos-card">{children}</div>
        </div>
      </div>
    </div>
  );
}
