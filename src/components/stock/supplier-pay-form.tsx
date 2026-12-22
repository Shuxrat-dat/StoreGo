"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { newClientUuid } from "@/components/kassa/sale-api";
import { Button } from "@/components/ui/button";
import { MoneyInput } from "@/components/ui/money-input";
import { formatMoney } from "@/lib/format";
import { useT } from "@/lib/i18n/client";
import { supplierTranslate, type SupplierKey } from "@/lib/i18n/supplier-messages";

type Source = "CASH_REGISTER" | "OUTSIDE";

const inputCls =
  "h-12 w-full min-w-0 rounded-lg border border-input bg-background px-3 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50";

// Оплата поставщику (H4): сумма, из кассы (только в своей открытой смене) или не из кассы, комментарий, подтверждение.
// Сервер проверяет право, смену и остаток долга; повтор с тем же clientUuid не создаёт вторую оплату.
export function SupplierPayForm({ supplierId, name, balance, shiftId }: { supplierId: string; name: string; balance: string; shiftId: string | null }) {
  const router = useRouter();
  const { locale, t: tm } = useT();
  const t = (key: SupplierKey, vars?: Record<string, string | number>) => supplierTranslate(locale, key, vars);
  const money = (v: string) => formatMoney(v, tm("money.suffix"));
  const uuid = useRef(newClientUuid());
  const [amount, setAmount] = useState("");
  const [source, setSource] = useState<Source>(shiftId ? "CASH_REGISTER" : "OUTSIDE");
  const [note, setNote] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const touch = () => {
    uuid.current = newClientUuid();
    setConfirming(false);
    setMessage(null);
  };
  const value = amount.trim().replace(/\s/g, "").replace(",", ".");
  const valid = /^\d{1,12}(\.\d{1,2})?$/.test(value) && Number(value) > 0;

  async function submit() {
    setPending(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/v1/suppliers/${supplierId}/payments`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ clientUuid: uuid.current, amount: value, source, shiftId: source === "CASH_REGISTER" ? shiftId : null, note: note.trim() || null }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok) {
        setMessage({ ok: true, text: t("pay.done", { sum: money(data.amount), balance: money(data.balance ?? "0") }) });
        uuid.current = newClientUuid();
        setAmount("");
        setNote("");
        router.refresh();
      } else {
        const details = data?.error?.details;
        const msg: string = data?.error?.message ?? "";
        setMessage({
          ok: false,
          text:
            details?.reason === "SUPPLIER_OVERPAY"
              ? t("pay.err.overpay", { sum: money(details.balance) })
              : msg === "Shift is not open"
                ? t("pay.err.shift")
                : t("pay.err.generic"),
        });
      }
    } catch {
      setMessage({ ok: false, text: t("pay.err.generic") });
    }
    setConfirming(false);
    setPending(false);
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!valid) return setMessage({ ok: false, text: t("pay.err.amount") });
        setConfirming(true);
      }}
      className="flex flex-col gap-3"
    >
      <div className="flex flex-col gap-1">
        <label htmlFor="supplier-pay-amount" className="text-sm font-medium">
          {t("pay.amount")}
        </label>
        <div className="flex gap-2">
          <MoneyInput
            bare
            id="supplier-pay-amount"
            value={amount}
            disabled={pending}
            onValueChange={(v) => {
              touch();
              setAmount(v);
            }}
            className={`${inputCls} text-right font-semibold tabular-nums`}
          />
          <Button
            type="button"
            variant="outline"
            size="lg"
            disabled={pending}
            onClick={() => {
              touch();
              setAmount(balance.replace(/\.00$/, ""));
            }}
          >
            {t("pay.all")}
          </Button>
        </div>
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">{t("pay.source")}</legend>
        {(["CASH_REGISTER", "OUTSIDE"] as const).map((s) => (
          <label key={s} className={`flex min-h-11 items-center gap-2 text-sm ${s === "CASH_REGISTER" && !shiftId ? "opacity-50" : ""}`}>
            <input
              type="radio"
              name="supplier-pay-source"
              value={s}
              checked={source === s}
              disabled={pending || (s === "CASH_REGISTER" && !shiftId)}
              onChange={() => {
                touch();
                setSource(s);
              }}
              className="size-5"
            />
            {t(s === "CASH_REGISTER" ? "pay.fromCash" : "pay.outside")}
          </label>
        ))}
        {!shiftId && <p className="text-xs text-pos-muted">{t("pay.noShift")}</p>}
      </fieldset>
      <label className="flex flex-col gap-1 text-sm font-medium">
        {t("pay.note")}
        <input
          value={note}
          maxLength={200}
          disabled={pending}
          onChange={(e) => {
            touch();
            setNote(e.target.value);
          }}
          className={inputCls}
        />
      </label>
      {confirming ? (
        <div role="alertdialog" className="flex flex-col gap-3 rounded-xl border border-pos-warning bg-pos-warning-soft p-3">
          <p className="font-medium">{t("pay.confirm", { name, sum: money(value), source: t(`source.${source}`) })}</p>
          <div className="flex gap-2">
            <Button type="button" size="lg" disabled={pending} onClick={submit}>
              {t("pay.yes")}
            </Button>
            <Button type="button" size="lg" variant="outline" disabled={pending} onClick={() => setConfirming(false)}>
              {t("pay.no")}
            </Button>
          </div>
        </div>
      ) : (
        <Button type="submit" size="lg" disabled={pending || amount.trim() === ""} className="w-fit">
          {t("pay.submit")}
        </Button>
      )}
      {message && (
        <p role={message.ok ? "status" : "alert"} className={`text-sm font-medium ${message.ok ? "text-pos-success" : "text-pos-danger"}`}>
          {message.text}
        </p>
      )}
    </form>
  );
}
