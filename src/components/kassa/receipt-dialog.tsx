"use client";

import { CircleCheck, TriangleAlert } from "lucide-react";
import { formatMoney } from "@/lib/format";
import { useT } from "@/lib/i18n/client";
import type { MessageKey } from "@/lib/i18n/messages";
import { money, stockText } from "./cart";
import type { ReceiptView } from "./sale-api";
import { formatTime } from "./time";

// Чек после проведения продажи. Всегда помечен «НЕ ФИСКАЛЬНЫЙ» (фискализации нет).
export function ReceiptDialog({
  receipt,
  change,
  storeName,
  onClose,
}: {
  receipt: ReceiptView;
  change: bigint;
  storeName: string;
  onClose: () => void;
}) {
  const { t, unit } = useT();
  const cur = t("pos.currency");
  const negativeNames = receipt.items
    .filter((i) => receipt.negativeStock?.includes(i.productId))
    .map((i) => i.name)
    .join(", ");

  return (
    <div className="absolute inset-0 z-10 flex items-center justify-center bg-pos-ink/50 p-4" role="dialog" aria-modal="true" aria-label={t("pos.receipt.title", { number: receipt.number })}>
      <div className="flex max-h-full w-full max-w-[460px] flex-col rounded-2xl bg-white shadow-pos-card">
        <div className="flex items-center gap-3 border-b border-pos-line p-5">
          <CircleCheck className="size-8 shrink-0 text-pos-success" aria-hidden />
          <div className="min-w-0">
            <h2 className="text-xl font-bold">{t("pos.receipt.title", { number: receipt.number })}</h2>
            <p className="truncate text-sm text-pos-muted">
              {storeName} · {formatTime(receipt.createdAt)}
            </p>
          </div>
        </div>

        <p className="mx-5 mt-4 rounded-lg bg-pos-warning-soft py-1.5 text-center text-xs font-bold tracking-wider text-pos-warning">
          {t("pos.receipt.notFiscal")}
        </p>

        <ul className="min-h-0 flex-1 divide-y divide-pos-line overflow-y-auto px-5 py-2 text-sm">
          {receipt.items.map((i, idx) => (
            <li key={`${i.productId}-${idx}`} className="flex items-baseline justify-between gap-3 py-2">
              <span className="min-w-0">
                <span className="block truncate font-medium">{i.name}</span>
                <span className="text-xs text-pos-muted">
                  {stockText(i.qty)} {unit(i.unitCode)} × {formatMoney(i.unitPrice, cur)}
                </span>
              </span>
              <span className="shrink-0 font-semibold tabular-nums">{formatMoney(i.lineTotal, cur)}</span>
            </li>
          ))}
        </ul>

        <dl className="mx-5 flex flex-col gap-1 rounded-xl bg-pos-tint p-3 text-sm">
          <div className="flex items-baseline justify-between">
            <dt className="font-bold">{t("pos.total")}</dt>
            <dd className="text-2xl font-extrabold tabular-nums">{formatMoney(receipt.total, cur)}</dd>
          </div>
          {receipt.payments.map((p) => (
            <div key={p.method} className="flex justify-between">
              <dt className="text-pos-muted">{t(p.method === "CASH" ? "pos.pay.cash" : "pos.pay.card")}</dt>
              <dd className="font-semibold tabular-nums">{formatMoney(p.amount, cur)}</dd>
            </div>
          ))}
          {change > BigInt(0) && (
            <div className="flex justify-between">
              <dt className="text-pos-muted">{t("pos.change")}</dt>
              <dd className="font-bold tabular-nums text-pos-success">
                {money(change)} {cur}
              </dd>
            </div>
          )}
        </dl>

        {negativeNames && (
          <p className="mx-5 mt-3 flex items-start gap-2 rounded-lg bg-pos-warning-soft p-2.5 text-xs font-medium text-pos-warning">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            {t("pos.receipt.negative" as MessageKey, { names: negativeNames })}
          </p>
        )}

        <div className="p-5">
          <button
            type="button"
            autoFocus
            onClick={onClose}
            className="flex h-12 w-full items-center justify-center rounded-xl bg-pos-primary text-base font-bold text-white hover:brightness-110"
          >
            {t("pos.receipt.new")}
          </button>
        </div>
      </div>
    </div>
  );
}
