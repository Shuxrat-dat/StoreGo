"use client";

import { RotateCcw, Trash2, X } from "lucide-react";
import { useT } from "@/lib/i18n/client";
import type { PosProduct } from "@/modules/inventory/service";
import { lineSom, money } from "./cart";
import type { CustomerChoice } from "./customer-picker";
import type { HeldCart } from "./held-carts";
import { formatTime } from "./time";

// Сумма отложенной корзины по текущим ценам (ручная цена строки сохраняется). Товары, которых больше нет в продаже, не считаются.
export function heldTotal(lines: HeldCart<CustomerChoice>["lines"], byId: Map<string, PosProduct>): { sum: bigint; count: number } {
  let sum = BigInt(0);
  let count = 0;
  for (const l of lines) {
    const p = byId.get(l.productId);
    const pkg = l.packageId ? p?.packages.find((k) => k.id === l.packageId) : null;
    if (!p || (l.packageId && !pkg)) continue;
    sum += lineSom(l.price ?? (pkg ? pkg.salePrice : p.salePrice), l.qtyMilli);
    count += 1;
  }
  return { sum, count };
}

// Список отложенных чеков (H5): вернуть в кассу или удалить.
export function HeldCartsDialog({
  held,
  byId,
  onRestore,
  onRemove,
  onClose,
}: {
  held: HeldCart<CustomerChoice>[];
  byId: Map<string, PosProduct>;
  onRestore: (id: string) => void;
  onRemove: (id: string) => void;
  onClose: () => void;
}) {
  const { t } = useT();
  const cur = t("pos.currency");
  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center bg-pos-ink/50 p-4" role="dialog" aria-modal="true" aria-label={t("pos.held.title")}>
      <div className="flex w-full max-w-[440px] flex-col gap-3 rounded-2xl bg-white p-4 shadow-pos-card">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold">{t("pos.held.title")}</h2>
          <button type="button" onClick={onClose} aria-label={t("pos.held.close")} className="flex size-11 items-center justify-center rounded-lg text-pos-muted hover:bg-pos-tint">
            <X className="size-5" aria-hidden />
          </button>
        </div>
        {held.length === 0 ? (
          <p className="py-6 text-center text-sm text-pos-muted">{t("pos.held.empty")}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {held.map((h, i) => {
              const { sum, count } = heldTotal(h.lines, byId);
              return (
                <li key={h.id} className="flex items-center gap-2 rounded-xl border border-pos-line p-2">
                  <button
                    type="button"
                    onClick={() => onRestore(h.id)}
                    className="flex min-h-14 min-w-0 flex-1 flex-col items-start justify-center rounded-lg px-2 text-left hover:bg-pos-tint"
                  >
                    <span className="flex items-center gap-1.5 font-semibold">
                      <RotateCcw className="size-4 text-pos-primary" aria-hidden />
                      {t("pos.held.item", { n: i + 1, sum: `${money(sum)} ${cur}` })}
                    </span>
                    <span className="truncate text-xs text-pos-muted">
                      {t("pos.held.meta", { count, time: formatTime(h.savedAt) })}
                      {h.customer ? ` · ${h.customer.name}` : ""}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onRemove(h.id)}
                    aria-label={t("pos.held.remove", { n: i + 1 })}
                    className="flex size-11 shrink-0 items-center justify-center rounded-lg text-pos-muted hover:bg-pos-danger-soft hover:text-pos-danger"
                  >
                    <Trash2 className="size-4" aria-hidden />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <p className="text-xs text-pos-muted">{t("pos.held.hint")}</p>
      </div>
    </div>
  );
}
