"use client";

import { HandCoins, Search, UserPlus, UserRound, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useT } from "@/lib/i18n/client";
import { money } from "./cart";
import type { MessageKey } from "@/lib/i18n/messages";

// debt — остаток долга клиента (насия, H1), строка "15000.00".
export type CustomerChoice = { id: string; name: string; phone: string; coins: number; debt: string };

// Клиент чека (K1): кассир по желанию находит клиента по имени или телефону либо заводит нового. Без клиента продажа идёт как обычно.
// Список показывается только после двух символов запроса: на кассе не выводим всю базу покупателей.
const MIN_QUERY = 2;

// onPayDebt — кнопка «Погасить долг» у выбранного клиента с долгом (нужна открытая смена).
export function CustomerPicker({
  customer,
  onChange,
  disabled,
  onPayDebt,
}: {
  customer: CustomerChoice | null;
  onChange: (c: CustomerChoice | null) => void;
  disabled: boolean;
  onPayDebt?: () => void;
}) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [q, setQ] = useState("");
  const [items, setItems] = useState<CustomerChoice[]>([]);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [error, setError] = useState<MessageKey | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    if (!open || creating || q.trim().length < MIN_QUERY) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/v1/customers?view=pos&q=${encodeURIComponent(q.trim())}`, { signal: controller.signal });
        if (res.ok) {
          setItems(((await res.json()) as { items: CustomerChoice[] }).items);
          setError(null);
        } else {
          setError("pos.customer.errGeneric");
        }
      } catch {
        // Запрос отменён новым вводом или сеть недоступна: список остаётся прежним.
      }
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [open, creating, q]);

  function close() {
    setOpen(false);
    setCreating(false);
    setQ("");
    setItems([]);
    setName("");
    setPhone("");
    setError(null);
  }

  function choose(c: CustomerChoice) {
    onChange(c);
    close();
  }

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setPending(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/customers", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name, phone }) });
      const data = await res.json().catch(() => null);
      if (res.ok) return choose(data as CustomerChoice);
      const err = data?.error;
      // Телефон уже есть в базе — это тот же человек: выбираем найденного, а не создаём дубль.
      if (err?.code === "CONFLICT" && err?.details?.customer) return choose(err.details.customer as CustomerChoice);
      if (err?.code === "FORBIDDEN") setError("pos.customer.errPlan");
      else if (err?.code === "VALIDATION_ERROR") setError(String(err.message ?? "").includes("Name") ? "pos.customer.errName" : "pos.customer.errPhone");
      else setError("pos.customer.errGeneric");
    } catch {
      setError("pos.customer.errNetwork");
    }
    setPending(false);
  }

  if (customer) {
    const debtWhole = BigInt(customer.debt.split(".")[0] || "0");
    return (
      <div className="mx-4 mt-2 flex flex-col gap-1.5 rounded-xl bg-pos-primary-soft px-3 py-2 text-sm">
      <div className="flex items-center gap-2">
        <UserRound className="size-4 shrink-0 text-pos-primary" aria-hidden />
        <span className="min-w-0 flex-1 truncate">
          <span className="font-semibold">{customer.name}</span> <span className="text-pos-muted">{customer.phone}</span>
          {customer.coins > 0 && <span className="ml-1.5 text-pos-success">· {customer.coins}</span>}
        </span>
        <button
          type="button"
          onClick={() => onChange(null)}
          disabled={disabled}
          aria-label={t("pos.customer.remove")}
          title={t("pos.customer.remove")}
          className="flex size-11 shrink-0 items-center justify-center rounded-lg text-pos-muted hover:bg-white disabled:opacity-50"
        >
          <X className="size-4" aria-hidden />
        </button>
      </div>
      {debtWhole > BigInt(0) && (
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold text-pos-danger">{t("pos.debt.current", { n: money(debtWhole) })}</span>
          {onPayDebt && (
            <button
              type="button"
              onClick={onPayDebt}
              disabled={disabled}
              className="flex h-11 items-center gap-1.5 rounded-lg border border-pos-danger/40 bg-white px-3 text-sm font-semibold text-pos-danger hover:bg-pos-danger-soft disabled:opacity-50"
            >
              <HandCoins className="size-4" aria-hidden />
              {t("pos.debt.pay")}
            </button>
          )}
        </div>
      )}
      </div>
    );
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        disabled={disabled}
        className="mx-4 mt-2 flex h-11 items-center justify-center gap-2 rounded-xl border border-dashed border-pos-line text-sm font-semibold text-pos-muted hover:bg-pos-tint disabled:opacity-50"
      >
        <UserPlus className="size-4" aria-hidden />
        {t("pos.customer.add")}
      </button>
    );
  }

  return (
    <div className="mx-4 mt-2 flex flex-col gap-2 rounded-xl border border-pos-line bg-pos-tint p-3">
      <div className="flex items-center justify-between">
        <span className="text-sm font-semibold">{creating ? t("pos.customer.create") : t("pos.customer.title")}</span>
        <button type="button" onClick={close} aria-label={t("pos.customer.close")} className="flex size-11 items-center justify-center rounded-lg text-pos-muted hover:bg-white">
          <X className="size-4" aria-hidden />
        </button>
      </div>
      {creating ? (
        <form onSubmit={create} className="flex flex-col gap-2" noValidate>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t("pos.customer.name")}
            aria-label={t("pos.customer.name")}
            maxLength={100}
            autoComplete="off"
            className="h-11 rounded-lg border border-pos-line bg-white px-3 text-base outline-none focus-visible:border-pos-primary"
          />
          <input
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder={t("pos.customer.phone")}
            aria-label={t("pos.customer.phone")}
            inputMode="tel"
            autoComplete="off"
            className="h-11 rounded-lg border border-pos-line bg-white px-3 text-base outline-none focus-visible:border-pos-primary"
          />
          <button type="submit" disabled={pending} className="h-11 rounded-lg bg-pos-primary text-sm font-semibold text-white disabled:opacity-60">
            {t("pos.customer.save")}
          </button>
          <button type="button" onClick={() => setCreating(false)} className="h-11 text-sm font-semibold text-pos-muted">
            {t("pos.customer.back")}
          </button>
        </form>
      ) : (
        <>
          <label className="flex items-center gap-2 rounded-lg border border-pos-line bg-white px-3">
            <Search className="size-4 shrink-0 text-pos-muted" aria-hidden />
            <input
              autoFocus
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={t("pos.customer.search")}
              aria-label={t("pos.customer.search")}
              autoComplete="off"
              className="h-11 min-w-0 flex-1 bg-transparent text-base outline-none"
            />
          </label>
          {q.trim().length >= MIN_QUERY && (
            <ul className="flex max-h-48 flex-col overflow-y-auto">
              {items.map((c) => (
                <li key={c.id}>
                  <button type="button" onClick={() => choose(c)} className="flex min-h-11 w-full flex-col items-start justify-center rounded-lg px-2 text-left hover:bg-white">
                    <span className="text-sm font-semibold">{c.name}</span>
                    <span className="text-xs text-pos-muted">{c.phone}</span>
                  </button>
                </li>
              ))}
              {items.length === 0 && <li className="px-2 py-2 text-sm text-pos-muted">{t("pos.customer.none")}</li>}
            </ul>
          )}
          <button type="button" onClick={() => { setCreating(true); setError(null); }} className="flex h-11 items-center justify-center gap-2 rounded-lg text-sm font-semibold text-pos-primary hover:bg-white">
            <UserPlus className="size-4" aria-hidden />
            {t("pos.customer.create")}
          </button>
        </>
      )}
      {error && (
        <p role="alert" className="rounded-lg bg-pos-danger-soft px-3 py-2 text-sm font-semibold text-pos-danger">
          {t(error)}
        </p>
      )}
    </div>
  );
}
