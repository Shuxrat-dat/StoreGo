"use client";

import { Banknote, Calculator, CreditCard } from "lucide-react";
import { useRef, useState } from "react";
import { MoneyInput } from "@/components/ui/money-input";
import { useT } from "@/lib/i18n/client";
import type { MessageKey } from "@/lib/i18n/messages";
import { formatMoneyInput } from "@/lib/money-input";
import { money, parseSom } from "./cart";
import type { CustomerChoice } from "./customer-picker";
import { NumPadDialog } from "./numpad-dialog";
import { newClientUuid } from "./sale-api";

type Method = "CASH" | "CARD";

type PayResult = { ok: true; balance: string } | { ok: false; key: MessageKey; vars?: Record<string, string>; sessionExpired?: boolean; retryable?: boolean };

// Погашение долга клиента (насия, H1): POST /customers/:id/debt-payments в открытой смене. Сервер проверяет остаток долга,
// смену и права; повтор с тем же clientUuid после сбоя сети не создаёт второе погашение.
async function postDebtPayment(customerId: string, body: { clientUuid: string; shiftId: string; method: Method; amount: string }): Promise<PayResult> {
  try {
    const res = await fetch(`/api/v1/customers/${customerId}/debt-payments`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => null);
    if (res.ok) return { ok: true, balance: String(data?.balance ?? "0.00") };
    const code: string | undefined = data?.error?.code;
    const details = data?.error?.details;
    if (code === "UNAUTHENTICATED" || res.status === 401) return { ok: false, key: "pos.session.expired", sessionExpired: true, retryable: true };
    if (details?.reason === "DEBT_OVERPAY") return { ok: false, key: "pos.debt.errOverpay", vars: { n: money(BigInt(String(details.balance).split(".")[0])) } };
    if (code === "VALIDATION_ERROR" && data?.error?.message === "Shift is not open") return { ok: false, key: "pos.sale.error.shift" };
    const byCode: Record<string, MessageKey> = { VALIDATION_ERROR: "error.validation", FORBIDDEN: "error.forbidden", NOT_FOUND: "error.notFound" };
    return { ok: false, key: (code && byCode[code]) || "error.unknown" };
  } catch {
    return { ok: false, key: "error.network", retryable: true };
  }
}

export function DebtPayDialog({
  customer,
  shiftId,
  onClose,
  onDone,
  onSessionExpired,
}: {
  customer: CustomerChoice;
  shiftId: string;
  onClose: () => void;
  // balance — остаток долга после погашения, строка "5000.00".
  onDone: (balance: string) => void;
  onSessionExpired: () => void;
}) {
  const { t } = useT();
  const cur = t("pos.currency");
  const debt = BigInt(customer.debt.split(".")[0] || "0");
  const [amount, setAmount] = useState(debt > BigInt(0) ? String(debt) : "");
  const [method, setMethod] = useState<Method>("CASH");
  const [pad, setPad] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<{ key: MessageKey; vars?: Record<string, string> } | null>(null);
  // Один clientUuid на попытку: повтор после сбоя сети не создаст второе погашение. Изменили сумму или способ — новая попытка.
  const uuid = useRef(newClientUuid());
  const touch = () => {
    uuid.current = newClientUuid();
    setError(null);
  };

  const parsed = amount.trim() === "" ? null : parseSom(amount);
  const valid = parsed !== null && parsed > BigInt(0);

  async function submit() {
    if (!valid || parsed === null) return setError({ key: "pos.debt.errAmount" });
    if (parsed > debt) return setError({ key: "pos.debt.errOverpay", vars: { n: money(debt) } });
    setPending(true);
    setError(null);
    const res = await postDebtPayment(customer.id, { clientUuid: uuid.current, shiftId, method, amount: `${parsed}.00` });
    setPending(false);
    if (res.ok) return onDone(res.balance);
    if (!res.retryable) uuid.current = newClientUuid();
    if (res.sessionExpired) return onSessionExpired();
    setError({ key: res.key, vars: res.vars });
  }

  const title = t("pos.debt.payTitle", { name: customer.name });
  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center bg-pos-ink/50 p-4" role="dialog" aria-modal="true" aria-label={title}>
      <div className="flex w-full max-w-[400px] flex-col gap-3 rounded-2xl bg-white p-4 shadow-pos-card">
        <h2 className="truncate text-base font-bold">{title}</h2>
        <p className="text-sm font-semibold text-pos-danger">{t("pos.debt.current", { n: `${money(debt)} ${cur}` })}</p>

        <div className="grid grid-cols-2 gap-1.5">
          {(
            [
              ["CASH", Banknote, "pos.pay.cash"],
              ["CARD", CreditCard, "pos.pay.card"],
            ] as const
          ).map(([id, Icon, key]) => (
            <button
              key={id}
              type="button"
              aria-pressed={method === id}
              disabled={pending}
              onClick={() => {
                touch();
                setMethod(id);
              }}
              className={`flex h-12 items-center justify-center gap-2 rounded-lg border text-sm font-semibold ${
                method === id ? "border-pos-primary bg-pos-primary text-white" : "border-pos-line bg-white hover:border-pos-primary/40"
              }`}
            >
              <Icon className="size-[18px]" aria-hidden />
              {t(key)}
            </button>
          ))}
        </div>

        <div className="flex items-center justify-between gap-2">
          <label htmlFor="pos-debt-pay" className="text-sm font-medium text-pos-muted">
            {t("pos.debt.amount")}
          </label>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={pending}
              aria-label={t("pos.pad.open")}
              title={t("pos.pad.open")}
              onClick={() => setPad(true)}
              className="flex size-11 shrink-0 items-center justify-center rounded-lg border border-pos-line text-pos-muted hover:border-pos-primary/40 hover:text-pos-primary disabled:opacity-50"
            >
              <Calculator className="size-5" aria-hidden />
            </button>
            <div className="flex h-11 w-[170px] items-center rounded-lg border border-pos-line px-3 focus-within:border-pos-primary">
              <MoneyInput
                bare
                decimals={0}
                id="pos-debt-pay"
                value={amount}
                disabled={pending}
                onValueChange={(v) => {
                  touch();
                  setAmount(v);
                }}
                className="min-w-0 flex-1 bg-transparent text-right text-sm font-semibold tabular-nums outline-none"
              />
              <span className="ml-1.5 w-7 text-xs text-pos-muted">{cur}</span>
            </div>
          </div>
        </div>

        {error && (
          <p role="alert" className="rounded-lg bg-pos-danger-soft px-3 py-2 text-sm font-semibold text-pos-danger">
            {t(error.key, error.vars)}
          </p>
        )}

        <div className="grid grid-cols-2 gap-2">
          <button type="button" disabled={pending} onClick={onClose} className="h-12 rounded-xl border border-pos-line bg-white text-base font-semibold disabled:opacity-50">
            {t("pos.debt.cancel")}
          </button>
          <button
            type="button"
            disabled={pending || !valid}
            onClick={submit}
            className="h-12 rounded-xl bg-pos-success text-base font-bold text-white hover:brightness-110 disabled:opacity-50"
          >
            {pending ? t("pos.pay.processing") : t("pos.debt.submit")}
          </button>
        </div>
      </div>
      {pad && (
        <NumPadDialog
          title={t("pos.debt.amount")}
          hint={t("pos.debt.current", { n: `${money(debt)} ${cur}` })}
          initial={amount}
          options={{ decimals: 0, maxInt: 12 }}
          display={formatMoneyInput}
          onCancel={() => setPad(false)}
          onDone={(raw) => {
            setPad(false);
            touch();
            setAmount(raw);
          }}
        />
      )}
    </div>
  );
}
