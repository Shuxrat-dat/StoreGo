"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/page";
import type { Locale } from "@/lib/i18n/config";
import { refundTranslate, type RefundKey } from "@/lib/i18n/refund-messages";

export type CashierRow = { userId: string; fullName: string; login: string; refundAllowed: boolean };

export function RefundPermissions({ locale, cashiers }: { locale: Locale; cashiers: CashierRow[] }) {
  const t = (key: RefundKey, vars?: Record<string, string | number>) => refundTranslate(locale, key, vars);
  const [rows, setRows] = useState(cashiers);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  async function toggle(row: CashierRow) {
    setPendingId(row.userId);
    setFailed(false);
    try {
      const res = await fetch(`/api/v1/users/${row.userId}/refund-permission`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ allowed: !row.refundAllowed }),
      });
      if (res.ok) {
        const data = (await res.json()) as { refundAllowed: boolean };
        setRows((prev) => prev.map((r) => (r.userId === row.userId ? { ...r, refundAllowed: data.refundAllowed } : r)));
      } else {
        setFailed(true);
      }
    } catch {
      setFailed(true);
    }
    setPendingId(null);
  }

  if (rows.length === 0) return <p className="text-neutral-500">{t("perm.empty")}</p>;
  return (
    <div className="flex flex-col gap-3">
      <ul className="flex flex-col gap-3">
        {rows.map((r) => (
          <li key={r.userId} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-pos-line bg-white p-4 shadow-pos-card">
            <span>
              <span className="block font-medium">{r.fullName}</span>
              <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
                <Badge tone={r.refundAllowed ? "success" : "neutral"}>{r.refundAllowed ? t("perm.allowed") : t("perm.denied")}</Badge>
                <span className="text-sm text-pos-muted">{r.login}</span>
              </span>
            </span>
            <Button type="button" size="lg" variant={r.refundAllowed ? "outline" : "default"} disabled={pendingId !== null} onClick={() => toggle(r)}>
              {r.refundAllowed ? t("perm.revoke") : t("perm.grant")}
            </Button>
          </li>
        ))}
      </ul>
      {failed && (
        <p role="alert" className="text-sm text-red-600">
          {t("perm.error")}
        </p>
      )}
    </div>
  );
}
