"use client";

import { LogOut, Menu, Receipt, ShoppingCart, Store, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { postAuth } from "@/components/auth/api";
import { StoreGoMark } from "@/components/brand/storego-logo";
import { useT } from "@/lib/i18n/client";
import type { MessageKey } from "@/lib/i18n/messages";
import { refundTranslate } from "@/lib/i18n/refund-messages";
import type { ShiftView } from "./shift-api";
import { formatTime } from "./time";

type NavItem = { key: string; icon: LucideIcon; href?: string; hotkey: string };

// Приложение «Касса» (D66): только продажа и чеки. Разделов кабинета (товары, склад, настройки) здесь нет.
const NAV: NavItem[] = [
  { key: "kassa", icon: ShoppingCart, href: "/pos", hotkey: "" },
  { key: "receipts", icon: Receipt, href: "/pos/receipts", hotkey: "" },
];

export function Sidebar({
  storeName,
  userName,
  shift,
  onCloseShift,
  receiptsCount,
  onOpenReceipts,
}: {
  storeName: string;
  userName: string;
  shift: ShiftView | null;
  // Кнопки смены есть только на экране продажи; на странице чеков их нет.
  onCloseShift?: () => void;
  receiptsCount?: number;
  onOpenReceipts?: () => void;
}) {
  const { t, locale } = useT();
  const router = useRouter();
  const pathname = usePathname();
  const [pending, setPending] = useState(false);
  // На телефоне меню — выезжающая панель; от md и шире — постоянная колонка слева, как раньше.
  const [open, setOpen] = useState(false);

  async function logout() {
    setPending(true);
    await postAuth("logout", {});
    router.replace("/login");
    router.refresh();
  }

  return (
    <>
    <button
      type="button"
      onClick={() => setOpen(true)}
      aria-label={t("pos.menu.open")}
      className="fixed left-2 top-3 z-[5] flex size-11 items-center justify-center rounded-xl border border-pos-line bg-white text-pos-ink shadow-pos-card md:hidden"
    >
      <Menu className="size-5" aria-hidden />
    </button>
    {open && <div className="fixed inset-0 z-30 bg-pos-ink/50 md:hidden" onClick={() => setOpen(false)} aria-hidden />}
    <aside
      className={`fixed inset-y-0 left-0 z-40 flex w-[260px] max-w-[85vw] shrink-0 flex-col overflow-y-auto bg-pos-nav text-pos-nav-ink transition-transform md:static md:z-auto md:w-[200px] md:max-w-none md:translate-x-0 min-[1600px]:w-[232px] ${
        open ? "translate-x-0" : "-translate-x-full"
      }`}
    >
      <div className="flex items-center gap-3 px-4 pb-5 pt-5 [@media(max-height:859px)]:pb-3 [@media(max-height:859px)]:pt-4">
        <StoreGoMark className="size-10 shrink-0" />
        <div className="min-w-0">
          <div className="text-lg font-bold leading-tight text-white">StoreGo</div>
          <div className="truncate text-xs text-pos-nav-ink">{t("pos.brand.tagline")}</div>
        </div>
      </div>

      <nav className="flex flex-1 flex-col gap-1 px-3" aria-label="StoreGo">
        {NAV.map(({ key, icon: Icon, href, hotkey }) => {
          const active = pathname === href;
          const cls = `flex h-11 items-center gap-3 rounded-xl px-3 text-sm font-medium transition-colors [@media(min-height:1000px)]:h-12 ${
            active ? "bg-pos-primary text-white" : "hover:bg-white/10 hover:text-white"
          }`;
          const content = (
            <>
              <Icon className="size-[18px] shrink-0" aria-hidden />
              <span className="flex-1 truncate text-left">{key === "receipts" ? refundTranslate(locale, "nav.receipts") : t(`pos.nav.${key}` as MessageKey)}</span>
              {hotkey && (
                <kbd
                  className={`rounded-md px-1.5 py-0.5 text-[11px] font-semibold ${
                    active ? "bg-white/20 text-white" : "bg-white/10 text-pos-nav-ink"
                  }`}
                >
                  {hotkey}
                </kbd>
              )}
            </>
          );
          return href ? (
            <Link key={key} href={href} className={cls} aria-current={active ? "page" : undefined} onClick={() => setOpen(false)}>
              {content}
            </Link>
          ) : (
            <button key={key} type="button" className={cls} aria-disabled="true">
              {content}
            </button>
          );
        })}
      </nav>

      <div className="flex flex-col gap-3 p-3 [@media(max-height:859px)]:gap-2">
        <div className="flex items-center gap-3 rounded-xl bg-white/5 p-3 [@media(max-height:859px)]:p-2">
          <div className="hidden size-10 shrink-0 items-center justify-center rounded-lg bg-white/10 text-white min-[1600px]:flex">
            <Store className="size-5" aria-hidden />
          </div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-semibold text-white">{storeName}</div>
          </div>
          <button
            type="button"
            onClick={logout}
            disabled={pending}
            aria-label={t("auth.logout")}
            title={t("auth.logout")}
            className="flex size-11 shrink-0 items-center justify-center rounded-lg text-red-300 hover:bg-white/10 disabled:opacity-60"
          >
            <LogOut className="size-[18px]" aria-hidden />
          </button>
        </div>

        <div className="rounded-xl bg-white/5 p-3 text-xs [@media(max-height:859px)]:p-2">
          <div className="mb-2 flex items-center justify-between">
            <span>{t("pos.store.shift")}</span>
            <span
              className={`rounded-full px-2 py-0.5 font-semibold ${
                shift ? "bg-emerald-400/15 text-emerald-300" : "bg-white/10 text-pos-nav-ink"
              }`}
            >
              {shift ? t("pos.store.open") : t("pos.store.closed")}
            </span>
          </div>
          <dl className="flex flex-col gap-1">
            <div className="flex justify-between gap-2">
              <dt>{t("pos.store.started")}</dt>
              <dd className="font-semibold text-white">{shift ? formatTime(shift.openedAt) : "—"}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt>{t("pos.cashier")}</dt>
              <dd className="truncate font-semibold text-white">{userName}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt>{t("pos.store.register")}</dt>
              <dd className="truncate font-semibold text-white">{shift?.registerName ?? "—"}</dd>
            </div>
          </dl>
          {onOpenReceipts && (
            <button
              type="button"
              onClick={onOpenReceipts}
              disabled={!shift}
              className="mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-lg border border-white/15 text-xs font-semibold text-white hover:bg-white/10 disabled:opacity-50 [@media(max-height:859px)]:mt-2"
            >
              <Receipt className="size-4" aria-hidden />
              {t("pos.receipts.button", { count: receiptsCount ?? 0 })}
            </button>
          )}
          {onCloseShift && (
            <button
              type="button"
              onClick={onCloseShift}
              disabled={!shift}
              className="mt-2 flex h-11 w-full items-center justify-center rounded-lg border border-white/15 text-xs font-semibold text-white hover:bg-white/10"
            >
              {t("pos.store.closeShift")}
            </button>
          )}
        </div>
      </div>
    </aside>
    </>
  );
}
