"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { Locale } from "@/lib/i18n/config";
import { customersTranslate, type CustomersKey } from "@/lib/i18n/customers-messages";

type Message = { ok: boolean; text: string };

// Ответ сервера об ошибке -> текст. Подробности клиента с таким же телефоном приходят в details.customer.
function errorText(t: (k: CustomersKey, v?: Record<string, string | number>) => string, status: number, data: unknown): string {
  const error = (data as { error?: { code?: string; message?: string; details?: { reason?: string; customer?: { name?: string } } } } | null)?.error;
  const code = error?.code;
  if (code === "CONFLICT" && error?.details?.reason === "PHONE_TAKEN") {
    const name = error.details.customer?.name;
    return name ? t("error.taken", { name }) : t("error.takenPlain");
  }
  if (code === "FORBIDDEN") return error?.details?.reason === "PLAN_FEATURE" ? t("error.plan") : t("error.forbidden");
  if (code === "NOT_FOUND") return t("error.notFound");
  if (code === "VALIDATION_ERROR") {
    const text = String(error?.message ?? "");
    if (text.includes("Phone")) return t("error.phone");
    if (text.includes("Name")) return t("error.name");
  }
  return status >= 500 ? t("error.generic") : t("error.phone");
}

async function send(method: "POST" | "PATCH", url: string, body: unknown): Promise<{ ok: true } | { ok: false; status: number; data: unknown }> {
  const res = await fetch(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (res.ok) return { ok: true };
  return { ok: false, status: res.status, data: await res.json().catch(() => null) };
}

// Общая форма «имя + телефон». customer задан — правка клиента, иначе — создание.
export function CustomerForm({ locale, customer }: { locale: Locale; customer?: { id: string; name: string; phone: string } }) {
  const router = useRouter();
  const t = (key: CustomersKey, vars?: Record<string, string | number>) => customersTranslate(locale, key, vars);
  const [name, setName] = useState(customer?.name ?? "");
  const [phone, setPhone] = useState(customer?.phone ?? "");
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setPending(true);
    setMessage(null);
    try {
      const result = customer ? await send("PATCH", `/api/v1/customers/${customer.id}`, { name, phone }) : await send("POST", "/api/v1/customers", { name, phone });
      if (result.ok) {
        setMessage({ ok: true, text: t("card.saved") });
        if (!customer) {
          setName("");
          setPhone("");
        }
        router.refresh();
      } else {
        setMessage({ ok: false, text: errorText(t, result.status, result.data) });
      }
    } catch {
      setMessage({ ok: false, text: t("error.network") });
    }
    setPending(false);
  }

  const idPrefix = customer ? "edit-customer" : "new-customer";
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3" noValidate>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${idPrefix}-name`}>{t("add.name")}</Label>
          <Input id={`${idPrefix}-name`} value={name} onChange={(e) => setName(e.target.value)} maxLength={100} disabled={pending} autoComplete="off" />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${idPrefix}-phone`}>{t("add.phone")}</Label>
          <Input id={`${idPrefix}-phone`} value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" disabled={pending} autoComplete="off" />
        </div>
      </div>
      <div>
        <Button type="submit" size="lg" disabled={pending}>
          {customer ? t("card.save") : t("add.submit")}
        </Button>
      </div>
      {message && (
        <p role={message.ok ? "status" : "alert"} className={`rounded-md p-3 text-sm ${message.ok ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-700"}`}>
          {message.text}
        </p>
      )}
    </form>
  );
}

type LoyaltyInitial = { accrualPercent: string; maxRedeemPercent: string; welcomeCoins: number };

// Настройки монет магазина (K2a): три числа целиком, только владелец. 0 — выключено.
export function LoyaltySettingsForm({ locale, initial }: { locale: Locale; initial: LoyaltyInitial }) {
  const router = useRouter();
  const t = (key: CustomersKey, vars?: Record<string, string | number>) => customersTranslate(locale, key, vars);
  const [accrual, setAccrual] = useState(initial.accrualPercent);
  const [maxRedeem, setMaxRedeem] = useState(initial.maxRedeemPercent);
  const [welcome, setWelcome] = useState(String(initial.welcomeCoins));
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setPending(true);
    setMessage(null);
    try {
      const res = await fetch("/api/v1/loyalty/settings", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ accrualPercent: accrual.replace(",", "."), maxRedeemPercent: maxRedeem.replace(",", "."), welcomeCoins: welcome }),
      });
      if (res.ok) {
        setMessage({ ok: true, text: t("loyalty.saved") });
        router.refresh();
      } else {
        const code = (await res.json().catch(() => null))?.error?.code;
        setMessage({ ok: false, text: code === "FORBIDDEN" ? t("error.forbidden") : res.status >= 500 ? t("error.generic") : t("loyalty.err") });
      }
    } catch {
      setMessage({ ok: false, text: t("error.network") });
    }
    setPending(false);
  }

  const field = (id: string, label: CustomersKey, value: string, set: (v: string) => void, mode: "decimal" | "numeric") => (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{t(label)}</Label>
      <Input id={id} value={value} onChange={(e) => set(e.target.value)} inputMode={mode} disabled={pending} autoComplete="off" />
    </div>
  );
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      {field("loyalty-accrual", "loyalty.accrual", accrual, setAccrual, "decimal")}
      {field("loyalty-redeem", "loyalty.maxRedeem", maxRedeem, setMaxRedeem, "decimal")}
      {field("loyalty-welcome", "loyalty.welcome", welcome, setWelcome, "numeric")}
      <div>
        <Button type="submit" size="lg" disabled={pending}>
          {t("loyalty.save")}
        </Button>
      </div>
      {message && (
        <p role={message.ok ? "status" : "alert"} className={`rounded-md p-3 text-sm ${message.ok ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-700"}`}>
          {message.text}
        </p>
      )}
    </form>
  );
}

// Ручная корректировка монет клиента (только владелец): целое со знаком и причина.
export function CoinsAdjustForm({ locale, customerId }: { locale: Locale; customerId: string }) {
  const router = useRouter();
  const t = (key: CustomersKey, vars?: Record<string, string | number>) => customersTranslate(locale, key, vars);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    const value = Number(amount.trim());
    if (!Number.isInteger(value) || value === 0 || note.trim().length < 3) return setMessage({ ok: false, text: t("coins.adjust.errInput") });
    setPending(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/v1/customers/${customerId}/coins`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ amount: value, note }) });
      if (res.ok) {
        setMessage({ ok: true, text: t("coins.adjust.done") });
        setAmount("");
        setNote("");
        router.refresh();
      } else {
        const error = (await res.json().catch(() => null))?.error;
        setMessage({
          ok: false,
          text:
            error?.details?.reason === "COINS_BALANCE"
              ? t("coins.adjust.errBalance", { n: error.details.balance })
              : error?.code === "FORBIDDEN"
                ? t("error.forbidden")
                : res.status >= 500
                  ? t("error.generic")
                  : t("coins.adjust.errInput"),
        });
      }
    } catch {
      setMessage({ ok: false, text: t("error.network") });
    }
    setPending(false);
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3" noValidate>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="coins-amount">{t("coins.adjust.amount")}</Label>
          <Input id="coins-amount" value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="numeric" disabled={pending} autoComplete="off" />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="coins-note">{t("coins.adjust.note")}</Label>
          <Input id="coins-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} disabled={pending} autoComplete="off" />
        </div>
      </div>
      <div>
        <Button type="submit" size="lg" variant="outline" disabled={pending}>
          {t("coins.adjust.submit")}
        </Button>
      </div>
      {message && (
        <p role={message.ok ? "status" : "alert"} className={`rounded-md p-3 text-sm ${message.ok ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-700"}`}>
          {message.text}
        </p>
      )}
    </form>
  );
}
