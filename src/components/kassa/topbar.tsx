"use client";

import { Plus, Printer, ReceiptText, Scale, ScanBarcode, ScanLine, Search, Smartphone } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useSyncExternalStore, useTransition, type RefObject } from "react";
import { LOCALES, type Locale } from "@/lib/i18n/config";
import { setLocale } from "@/lib/i18n/actions";
import { useT } from "@/lib/i18n/client";
import type { MessageKey } from "@/lib/i18n/messages";
import { loadPrintWidth, savePrintWidth, type PrintWidth } from "./print-width";

const CHIP = "flex h-11 items-center gap-2 rounded-xl border px-2.5 text-left shadow-pos-card";

// Устройство, которое система не видит: серая метка без кнопки. Не подключено — так и написано.
function StaticChip({ icon: Icon, label, status, hint }: { icon: typeof Scale; label: string; status: string; hint: string }) {
  return (
    <li title={`${label}: ${hint}`} className={`${CHIP} border-dashed border-pos-line bg-pos-tint text-pos-muted`}>
      <Icon className="size-[18px] shrink-0" aria-hidden />
      <div className="hidden leading-tight min-[1700px]:block">
        <div className="text-xs font-semibold">{label}</div>
        <div className="text-[11px] font-medium">{status}</div>
      </div>
    </li>
  );
}

// Ширина ленты хранится в браузере моноблока (тот же ключ, что и в окне чека).
function subscribeWidth(onChange: () => void) {
  window.addEventListener("storage", onChange);
  return () => window.removeEventListener("storage", onChange);
}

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
  onNewProduct,
  userName,
  roleLabel,
}: {
  query: string;
  onQuery: (value: string) => void;
  onEnter: () => void;
  inputRef: RefObject<HTMLInputElement | null>;
  // Открыть окно «Новый товар» (товар без штрихкода или с ручным вводом).
  onNewProduct: () => void;
  userName: string;
  roleLabel: string;
}) {
  const { t } = useT();
  const savedWidth = useSyncExternalStore(subscribeWidth, () => loadPrintWidth(), () => "80" as PrintWidth);
  const [chosenWidth, setChosenWidth] = useState<PrintWidth | null>(null);
  const width = chosenWidth ?? savedWidth;
  function toggleWidth() {
    const next: PrintWidth = width === "80" ? "58" : "80";
    setChosenWidth(next);
    savePrintWidth(next);
  }
  const focusSearch = () => inputRef.current?.focus();
  return (
    <header className="flex h-[68px] shrink-0 items-center gap-3 pl-14 pr-2 md:px-4">
      <label className="flex h-11 min-w-0 max-w-[560px] flex-1 md:min-w-[200px] items-center gap-2 rounded-xl border border-pos-line bg-white px-3 shadow-pos-card focus-within:border-pos-primary">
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
        <kbd className="hidden rounded-md bg-pos-tint px-1.5 py-0.5 text-[11px] font-semibold text-pos-muted md:block">F2</kbd>
      </label>

      <button
        type="button"
        aria-label={t("pos.scan")}
        title={t("pos.scan")}
        onClick={focusSearch}
        className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-pos-primary/30 bg-pos-primary-soft text-pos-primary"
      >
        <ScanBarcode className="size-5" aria-hidden />
      </button>

      <button
        type="button"
        title={t("pos.quick.new")}
        onClick={onNewProduct}
        className="flex h-11 shrink-0 items-center gap-1.5 rounded-xl border border-pos-line bg-white px-3 text-sm font-semibold shadow-pos-card hover:bg-pos-tint"
      >
        <Plus className="size-[18px]" aria-hidden />
        <span className="hidden min-[1100px]:inline">{t("pos.quick.new")}</span>
      </button>

      <ul className="hidden items-center gap-2 min-[1280px]:flex">
        <li>
          <button
            type="button"
            title={t("pos.hw.scannerHint")}
            onClick={focusSearch}
            className={`${CHIP} border-pos-primary/30 bg-pos-primary-soft`}
          >
            <ScanLine className="size-[18px] shrink-0 text-pos-primary" aria-hidden />
            <div className="hidden leading-tight min-[1700px]:block">
              <div className="text-xs font-semibold">{t("pos.hw.scanner")}</div>
              <div className="text-[11px] font-medium text-pos-muted">{t("pos.hw.ready")}</div>
            </div>
          </button>
        </li>
        <StaticChip icon={Scale} label={t("pos.hw.scale")} status={t("pos.hw.notConnected")} hint={t("pos.hw.scaleHint")} />
        <li>
          <button type="button" title={t("pos.hw.printerHint")} onClick={toggleWidth} className={`${CHIP} border-pos-line bg-white`}>
            <Printer className="size-[18px] shrink-0 text-pos-ink" aria-hidden />
            <div className="leading-tight">
              <div className="hidden text-xs font-semibold min-[1700px]:block">{t("pos.hw.printer")}</div>
              <div className="text-[11px] font-medium text-pos-muted">{t("pos.hw.printerRibbon", { w: width })}</div>
            </div>
          </button>
        </li>
        <StaticChip icon={ReceiptText} label={t("pos.hw.kkm")} status={t("pos.hw.notConnected")} hint={t("pos.hw.kkmHint")} />
        <StaticChip icon={Smartphone} label={t("pos.hw.terminal")} status={t("pos.hw.manual")} hint={t("pos.hw.terminalHint")} />
      </ul>

      <div className="ml-auto hidden items-center gap-3 md:flex">
        <LangToggle />
        <div className="flex items-center gap-2.5">
          <div className="flex size-10 items-center justify-center rounded-full bg-pos-nav text-sm font-bold text-white">
            {userName.trim().charAt(0).toUpperCase()}
          </div>
          <div className="hidden leading-tight min-[1500px]:block">
            <div className="max-w-[140px] truncate text-sm font-semibold">{userName}</div>
            <div className="text-xs text-pos-muted">{roleLabel}</div>
          </div>
        </div>
      </div>
    </header>
  );
}
