"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/page";
import type { Locale } from "@/lib/i18n/config";
import { refundTranslate, type RefundKey } from "@/lib/i18n/refund-messages";

export type CashierRow = { userId: string; fullName: string; login: string; refundAllowed: boolean; priceOverrideAllowed: boolean; debtAllowed: boolean };

// Разрешения кассира, которые выдаёт только владелец: возвраты, ручная цена в чеке (G3, D90) и продажа в долг (H1, D91).
type Kind = "refund" | "price" | "debt";
const KINDS: Kind[] = ["refund", "price", "debt"];
const FIELD: Record<Kind, "refundAllowed" | "priceOverrideAllowed" | "debtAllowed"> = { refund: "refundAllowed", price: "priceOverrideAllowed", debt: "debtAllowed" };
const PATH: Record<Kind, string> = { refund: "refund-permission", price: "price-permission", debt: "debt-permission" };
const TITLE: Record<Kind, RefundKey> = { refund: "perm.refunds", price: "perm.price", debt: "perm.debt" };
const STATE: Record<Kind, [RefundKey, RefundKey]> = {
  refund: ["perm.allowed", "perm.denied"],
  price: ["perm.price.allowed", "perm.price.denied"],
  debt: ["perm.debt.allowed", "perm.debt.denied"],
};

export function RefundPermissions({ locale, cashiers }: { locale: Locale; cashiers: CashierRow[] }) {
  const t = (key: RefundKey, vars?: Record<string, string | number>) => refundTranslate(locale, key, vars);
  const [rows, setRows] = useState(cashiers);
  const [pending, setPending] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  async function toggle(row: CashierRow, kind: Kind) {
    const field = FIELD[kind];
    setPending(`${row.userId}:${kind}`);
    setFailed(false);
    try {
      const res = await fetch(`/api/v1/users/${row.userId}/${PATH[kind]}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ allowed: !row[field] }),
      });
      if (res.ok) {
        const data = (await res.json()) as Partial<Record<typeof field, boolean>>;
        setRows((prev) => prev.map((r) => (r.userId === row.userId ? { ...r, [field]: data[field] === true } : r)));
      } else {
        setFailed(true);
      }
    } catch {
      setFailed(true);
    }
    setPending(null);
  }

  if (rows.length === 0) return <p className="text-neutral-500">{t("perm.empty")}</p>;
  return (
    <div className="flex flex-col gap-3">
      <ul className="flex flex-col gap-3">
        {rows.map((r) => (
          <li key={r.userId} className="flex flex-col gap-3 rounded-2xl border border-pos-line bg-white p-4 shadow-pos-card">
            <span>
              <span className="block font-medium">{r.fullName}</span>
              <span className="text-sm text-pos-muted">{r.login}</span>
            </span>
            {KINDS.map((kind) => {
              const on = r[FIELD[kind]];
              const label = STATE[kind][on ? 0 : 1];
              return (
                <div key={kind} className="flex flex-wrap items-center justify-between gap-3 border-t border-pos-line pt-3">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium">{t(TITLE[kind])}</span>
                    <Badge tone={on ? "success" : "neutral"}>{t(label)}</Badge>
                  </span>
                  <Button type="button" size="lg" variant={on ? "outline" : "default"} disabled={pending !== null} onClick={() => toggle(r, kind)}>
                    {on ? t("perm.revoke") : t("perm.grant")}
                  </Button>
                </div>
              );
            })}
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
