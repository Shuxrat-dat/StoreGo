"use client";

import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MoneyInput } from "@/components/ui/money-input";
import { formatMoney } from "@/lib/format";
import type { Locale } from "@/lib/i18n/config";
import { unitLabel } from "@/lib/i18n/messages";
import { qtyUnitLabel } from "@/lib/receipt-line";
import { coinsBackFor } from "@/modules/loyalty/math";
import { refundTranslate, type RefundKey } from "@/lib/i18n/refund-messages";
import { newClientUuid, postRefund, type RefundDoc, type RefundList, type SaleView } from "./refund-api";
import {
  checkPayout,
  checkQty,
  debtRefund,
  defaultPayout,
  formatCents,
  formatMilli,
  lineRefundCents,
  parseCents,
  parseQtyMilli,
  payoutCaps,
  type PayMethod,
} from "./refund-math";

const METHODS: PayMethod[] = ["CASH", "CARD"];

export function RefundDialog({
  locale,
  sale,
  list,
  shiftId,
  onClose,
  onDone,
}: {
  locale: Locale;
  sale: SaleView;
  list: RefundList;
  shiftId: string;
  onClose: () => void;
  onDone: (refund: RefundDoc) => void;
}) {
  const t = (key: RefundKey, vars?: Record<string, string | number>) => refundTranslate(locale, key, vars);
  const money = (cents: bigint) => formatMoney(formatCents(cents), t("currency"));
  // Один clientUuid на попытку: повтор после сбоя сети не создаст дубль. Если поля изменили — новая попытка.
  const uuid = useRef(newClientUuid());
  const [qtys, setQtys] = useState<Record<string, string>>({});
  const [reason, setReason] = useState("");
  const [payoutInput, setPayoutInput] = useState<Record<PayMethod, string> | null>(null);
  const [pending, setPending] = useState(false);
  const [errorKey, setErrorKey] = useState<RefundKey | null>(null);
  const touch = () => {
    uuid.current = newClientUuid();
    setErrorKey(null);
  };

  const baseCaps = payoutCaps(sale.payments, list.refunds.flatMap((r) => r.payments));
  const rows = list.items.filter((i) => (parseQtyMilli(i.remainingQty) ?? BigInt(0)) > BigInt(0));
  const checks = rows.map((item) => ({ item, check: checkQty(qtys[item.saleItemId] ?? "", item) }));
  const invalid = checks.some((c) => c.check !== "empty" && !c.check.ok);
  const chosen = checks.flatMap((c) => (c.check !== "empty" && c.check.ok ? [{ item: c.item, milli: c.check.milli }] : []));
  const total = chosen.reduce((sum, c) => sum + lineRefundCents(c.milli, c.item), BigInt(0));
  // Монеты клиента (K2a): потраченные в чеке монеты сервер возвращает сам, пропорционально возврату; деньгами выплачивается остальное.
  const sumNum = (values: string[]) => values.reduce((acc, v) => acc + Number(v), 0);
  const coinsBack =
    total > BigInt(0)
      ? coinsBackFor({
          saleTotal: Number(sale.total),
          alreadyRefundedTotal: sumNum(list.refunds.map((r) => r.total)),
          refundTotal: Number(total / BigInt(100)),
          coinsPaid: sumNum(sale.payments.filter((p) => p.method === "COINS").map((p) => p.amount)),
          alreadyCoinsBack: sumNum(list.refunds.flatMap((r) => r.payments).filter((p) => p.method === "COINS").map((p) => p.amount)),
        })
      : 0;
  const afterCoins = total - BigInt(coinsBack) * BigInt(100);
  // Чек в долг (H1): возврат сначала уменьшает долг клиента; погашенная клиентом часть долга выплачивается наличными.
  const debt = debtRefund({ refundCents: afterCoins, paid: sale.payments, refunded: list.refunds.flatMap((r) => r.payments), customerDebt: list.customerDebt ?? null });
  const caps = { CASH: baseCaps.CASH + debt.cashExtra, CARD: baseCaps.CARD };
  const moneyTotal = afterCoins - debt.debtBack;
  const auto = defaultPayout(moneyTotal, caps);
  const payout: Record<PayMethod, bigint> = payoutInput
    ? { CASH: parseCents(payoutInput.CASH || "0") ?? -BigInt(1), CARD: parseCents(payoutInput.CARD || "0") ?? -BigInt(1) }
    : auto;
  const shownPayout = (m: PayMethod) => payoutInput?.[m] ?? formatCents(auto[m]);

  async function submit() {
    if (invalid) return setErrorKey("error.qty");
    if (chosen.length === 0) return setErrorKey("error.noItems");
    const cleanReason = reason.trim();
    if (cleanReason.length < 3 || cleanReason.length > 200) return setErrorKey("error.reason");
    const check = checkPayout(moneyTotal, payout, caps);
    if (check === "sum") return setErrorKey("error.payments");
    if (check === "cap") return setErrorKey("error.cap");
    setPending(true);
    setErrorKey(null);
    const res = await postRefund(sale.id, {
      clientUuid: uuid.current,
      shiftId,
      reason: cleanReason,
      items: chosen.map((c) => ({ saleItemId: c.item.saleItemId, qty: formatMilli(c.milli) })),
      payments: METHODS.filter((m) => payout[m] > BigInt(0)).map((m) => ({ method: m, amount: formatCents(payout[m]) })),
    });
    setPending(false);
    if (res.ok) onDone(res.refund);
    else setErrorKey(res.key);
  }

  return (
    <div className="fixed inset-0 z-20 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-label={t("dialog.title", { number: sale.number })}>
      <div className="flex max-h-full w-full max-w-xl flex-col gap-4 overflow-y-auto rounded-xl bg-background p-5 shadow-xl">
        <h2 className="text-xl font-semibold">{t("dialog.title", { number: sale.number })}</h2>

        <ul className="flex flex-col gap-3">
          {rows.map((item) => {
            const raw = qtys[item.saleItemId] ?? "";
            const check = checkQty(raw, item);
            const bad = check !== "empty" && !check.ok;
            return (
              <li key={item.saleItemId} className="flex items-center gap-3">
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{item.name}</div>
                  <div className="text-xs text-neutral-500">
                    {formatMoney(item.unitPrice, t("currency"))} · {t("dialog.left", { qty: `${item.remainingQty} ${qtyUnitLabel(item, (c) => unitLabel(locale, c))}` })}
                  </div>
                </div>
                <Input
                  inputMode="decimal"
                  aria-label={`${t("dialog.qty")}: ${item.name}`}
                  aria-invalid={bad}
                  className="w-24 text-right"
                  value={raw}
                  disabled={pending}
                  onChange={(e) => {
                    touch();
                    setQtys({ ...qtys, [item.saleItemId]: e.target.value });
                  }}
                />
              </li>
            );
          })}
        </ul>

        <label className="flex flex-col gap-1 text-sm font-medium">
          {t("dialog.reason")}
          <Input
            value={reason}
            maxLength={200}
            placeholder={t("dialog.reasonHint")}
            disabled={pending}
            onChange={(e) => {
              touch();
              setReason(e.target.value);
            }}
          />
        </label>

        <div className="flex items-baseline justify-between text-lg font-semibold">
          <span>{t("dialog.sum")}</span>
          <span>{money(total)}</span>
        </div>

        {coinsBack > 0 && (
          <p className="rounded-lg bg-emerald-50 p-3 text-sm font-medium text-emerald-800">
            {t("dialog.coinsBack", { n: coinsBack })} · {t("dialog.moneyDue", { sum: money(moneyTotal) })}
          </p>
        )}

        {debt.debtBack > BigInt(0) && (
          <p className="rounded-lg bg-amber-50 p-3 text-sm font-medium text-amber-800">
            {t("dialog.debtBack", { sum: money(debt.debtBack) })} · {t("dialog.moneyDue", { sum: money(moneyTotal) })}
          </p>
        )}

        {moneyTotal > BigInt(0) && (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-sm font-medium">{t("dialog.payout")}</legend>
            {METHODS.filter((m) => caps[m] > BigInt(0)).map((m) => (
              <label key={m} className="flex items-center gap-3 text-sm">
                <span className="w-28">{t(`paid.${m}`)}</span>
                <MoneyInput
                  className="w-36 text-right"
                  value={shownPayout(m)}
                  disabled={pending}
                  onValueChange={(v) => {
                    touch();
                    setPayoutInput({ CASH: shownPayout("CASH"), CARD: shownPayout("CARD"), [m]: v });
                  }}
                />
                <span className="text-xs text-neutral-500">{t("dialog.payCap", { amount: money(caps[m]) })}</span>
              </label>
            ))}
            {payout.CARD > BigInt(0) && <p className="text-sm text-amber-700">{t("dialog.cardManual")}</p>}
          </fieldset>
        )}

        {errorKey && (
          <p role="alert" className="text-sm text-red-600">
            {t(errorKey)}
          </p>
        )}

        <div className="flex justify-end gap-2">
          <Button type="button" size="lg" variant="outline" disabled={pending} onClick={onClose}>
            {t("dialog.cancel")}
          </Button>
          <Button type="button" size="lg" disabled={pending} onClick={submit}>
            {t("dialog.submit")}
          </Button>
        </div>
      </div>
    </div>
  );
}
