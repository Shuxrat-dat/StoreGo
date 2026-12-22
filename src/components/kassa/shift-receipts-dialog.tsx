"use client";

import { Printer, Receipt } from "lucide-react";
import { formatMoney } from "@/lib/format";
import { useT } from "@/lib/i18n/client";
import type { ReceiptView } from "./sale-api";
import { Modal } from "./shift-dialogs";
import { formatTime } from "./time";

// Чеки текущей смены крупным списком (под палец, виден и на экране 1024×768, где нижняя полоса «Последние чеки» скрыта).
// Нажатие на чек открывает его для повторной печати (копия).
export function ShiftReceiptsDialog({ sales, onOpen, onClose }: { sales: ReceiptView[]; onOpen: (sale: ReceiptView) => void; onClose: () => void }) {
  const { t } = useT();
  const cur = t("pos.currency");
  return (
    <Modal icon={<Receipt className="size-5" aria-hidden />} title={t("pos.receipts.title")} hint={t("pos.receipts.hint")}>
      {sales.length === 0 ? (
        <p className="rounded-lg bg-pos-tint p-3 text-center text-sm text-pos-muted">{t("pos.recent.empty")}</p>
      ) : (
        <ul className="-mx-1 flex max-h-[360px] flex-col gap-1.5 overflow-y-auto px-1">
          {sales.map((s) => {
            const methods = new Set(s.payments.map((p) => p.method));
            const method = methods.size > 1 ? "pos.pay.mixed" : methods.has("CARD") ? "pos.pay.card" : methods.has("COINS") ? "pos.pay.coins" : methods.has("DEBT") ? "pos.pay.debt" : "pos.pay.cash";
            return (
              <li key={s.id}>
                <button
                  type="button"
                  onClick={() => onOpen(s)}
                  aria-label={t("pos.recent.open", { number: s.number })}
                  className="flex min-h-12 w-full items-center gap-3 rounded-xl border border-pos-line bg-white px-3 text-left text-sm hover:bg-pos-tint active:scale-[0.99]"
                >
                  <Printer className="size-4 shrink-0 text-pos-primary" aria-hidden />
                  <span className="font-bold">№{s.number}</span>
                  <span className="text-pos-muted">{formatTime(s.createdAt)}</span>
                  <span className="ml-auto font-bold tabular-nums">{formatMoney(s.total, cur)}</span>
                  <span className="hidden text-xs text-pos-muted min-[1100px]:inline">{t(method)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <button
        type="button"
        autoFocus
        onClick={onClose}
        className="mt-4 flex h-12 w-full items-center justify-center rounded-xl bg-pos-primary text-base font-bold text-white hover:brightness-110"
      >
        {t("pos.receipt.close")}
      </button>
    </Modal>
  );
}
