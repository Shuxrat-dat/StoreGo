"use client";

import { Bell, ChevronDown, Printer, ReceiptText, Scale, ScanBarcode, ScanLine, Search, Smartphone, type LucideIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTransition, type RefObject } from "react";
import { LOCALES, type Locale } from "@/lib/i18n/config";
import { setLocale } from "@/lib/i18n/actions";
import { useT } from "@/lib/i18n/client";
import type { MessageKey } from "@/lib/i18n/messages";

// Статусы оборудования — только визуальный макет: устройства не подключаются.
const HARDWARE: { key: string; icon: LucideIcon }[] = [
  { key: "scanner", icon: ScanLine },
  { key: "scale", icon: Scale },
  { key: "printer", icon: Printer },
  { key: "kkm", icon: ReceiptText },
  { key: "terminal", icon: Smartphone },
];

function LangToggle() {
  const router = useRouter();
  const { locale, t } = useT();
  const [pending, startTransition] = useTransition();

  function select(next: Locale) {
    startTransition(async () => {
      await setLocale(next);
      router.refresh();
    });
  }

  return (
    <div role="group" aria-label={t("lang.label")} className="flex rounded-xl border border-pos-line bg-pos-tint p-0.5">
      {LOCALES.map((l) => (
        <button
          key={l}
          type="button"
          disabled={pending}
          aria-pressed={l === locale}
          onClick={() => select(l)}
          className={`h-11 min-w-11 rounded-[10px] px-3 text-sm font-semibold transition-colors ${
            l === locale ? "bg-pos-primary text-white" : "text-pos-muted hover:text-pos-ink"
          }`}
        >
          <span className="min-[1600px]:hidden">{t(`lang.${l}` as MessageKey)}</span>
          <span className="hidden min-[1600px]:inline">{t(`pos.lang.${l}` as MessageKey)}</span>
        </button>
      ))}
    </div>
  );
}

export function Topbar({
  query,
  onQuery,
  onEnter,
  inputRef,
  userName,
  roleLabel,
}: {
  query: string;
  onQuery: (value: string) => void;
  onEnter: () => void;
  inputRef: RefObject<HTMLInputElement | null>;
  userName: string;
  roleLabel: string;
}) {
  const { t } = useT();
  return (
    <header className="flex h-[68px] shrink-0 items-center gap-3 px-4">
      <label className="flex h-11 min-w-[200px] max-w-[560px] flex-1 items-center gap-2 rounded-xl border border-pos-line bg-white px-3 shadow-pos-card focus-within:border-pos-primary">
        <Search className="size-[18px] shrink-0 text-pos-muted" aria-hidden />
        <input
          ref={inputRef}
          type="search"
          autoFocus
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              onEnter();
            }
          }}
          placeholder={t("pos.search.placeholder")}
          className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-pos-muted"
        />
        <kbd className="rounded-md bg-pos-tint px-1.5 py-0.5 text-[11px] font-semibold text-pos-muted">F2</kbd>
      </label>

      <button
        type="button"
        aria-label={t("pos.scan")}
        title={t("pos.scan")}
        className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-pos-primary/30 bg-pos-primary-soft text-pos-primary"
      >
        <ScanBarcode className="size-5" aria-hidden />
      </button>

      <ul className="hidden items-center gap-2 min-[1280px]:flex">
        {HARDWARE.map(({ key, icon: Icon }) => {
          const label = t(`pos.hw.${key}` as MessageKey);
          return (
            <li
              key={key}
              title={`${label} — ${t("pos.hw.mock")}`}
              className="flex h-11 items-center gap-2 rounded-xl border border-pos-line bg-white px-2.5 shadow-pos-card"
            >
              <Icon className="size-[18px] shrink-0 text-pos-ink" aria-hidden />
              <div className="hidden leading-tight min-[1700px]:block">
                <div className="text-xs font-semibold">{label}</div>
                <div className="text-[11px] font-medium text-pos-muted">{t("pos.hw.mock")}</div>
              </div>
            </li>
          );
        })}
      </ul>

      <div className="ml-auto flex items-center gap-3">
        <LangToggle />
        <button
          type="button"
          aria-label={t("pos.notifications")}
          className="relative flex size-11 items-center justify-center rounded-xl border border-pos-line bg-white shadow-pos-card"
        >
          <Bell className="size-5" aria-hidden />
          <span className="absolute right-2.5 top-2.5 size-2 rounded-full bg-pos-danger" />
        </button>
        <div className="flex items-center gap-2.5">
          <div className="flex size-10 items-center justify-center rounded-full bg-pos-nav text-sm font-bold text-white">
            {userName.trim().charAt(0).toUpperCase()}
          </div>
          <div className="hidden leading-tight min-[1500px]:block">
            <div className="max-w-[140px] truncate text-sm font-semibold">{userName}</div>
            <div className="text-xs text-pos-muted">{roleLabel}</div>
          </div>
          <ChevronDown className="hidden size-4 text-pos-muted min-[1500px]:block" aria-hidden />
        </div>
      </div>
    </header>
  );
}
