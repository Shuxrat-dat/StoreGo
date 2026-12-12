"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card } from "@/components/ui/page";
import type { Locale } from "@/lib/i18n/config";
import { printerTranslate, type PrinterKey } from "@/lib/i18n/printer-messages";

// Телефон магазина на чеке («Murojat uchun: …»). Сохраняется в PUT /api/v1/equipment/receipt-contact (право printer.manage).
export function ReceiptContactForm({ locale, initialPhone }: { locale: Locale; initialPhone: string | null }) {
  const t = (key: PrinterKey) => printerTranslate(locale, key);
  const [phone, setPhone] = useState(initialPhone ?? "");
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const value = phone.trim();
    if (value.length > 40 || !/^[0-9+\-() ]*$/.test(value)) {
      setMessage({ kind: "error", text: t("contact.invalid") });
      return;
    }
    setPending(true);
    setMessage(null);
    try {
      const res = await fetch("/api/v1/equipment/receipt-contact", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ phone: value }),
      });
      if (res.ok) setMessage({ kind: "ok", text: value ? t("contact.saved") : t("contact.removed") });
      else if (res.status === 403) setMessage({ kind: "error", text: t("err.forbidden") });
      else setMessage({ kind: "error", text: t("contact.invalid") });
    } catch {
      setMessage({ kind: "error", text: t("err.network") });
    }
    setPending(false);
  }

  return (
    <Card>
      <h2 className="mb-1 text-lg font-semibold">{t("contact.title")}</h2>
      <p className="mb-4 text-sm text-neutral-500">{t("contact.hint")}</p>
      <form onSubmit={save} className="flex flex-col gap-3" noValidate>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="receipt-phone">{t("contact.label")}</Label>
          <Input
            id="receipt-phone"
            inputMode="tel"
            maxLength={40}
            placeholder="+998 90 123 45 67"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            disabled={pending}
          />
        </div>
        <div>
          <Button type="submit" disabled={pending}>
            {t("contact.save")}
          </Button>
        </div>
        {message && (
          <p role="status" className={message.kind === "ok" ? "text-sm text-green-700" : "text-sm text-red-600"}>
            {message.text}
          </p>
        )}
      </form>
    </Card>
  );
}
