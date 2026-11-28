"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useT } from "@/lib/i18n/client";
import { stocktakeTranslate, type StocktakeKey } from "@/lib/i18n/stocktake-messages";

// Новая ревизия (H2): весь магазин или одна категория. Если ревизия уже идёт — ссылка на неё вместо формы.
export function StocktakeCreate({ categories, open }: { categories: { id: string; name: string }[]; open: { id: string; number: number } | null }) {
  const router = useRouter();
  const { locale } = useT();
  const t = (key: StocktakeKey, vars?: Record<string, string | number>) => stocktakeTranslate(locale, key, vars);
  const [categoryId, setCategoryId] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<{ text: string; open?: { id: string; number: number } } | null>(null);

  if (open) {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-sm">{t("new.open", { number: open.number })}</p>
        <Link href={`/app/stock/stocktakes/${open.id}`} className="inline-flex h-12 w-fit items-center rounded-lg bg-pos-primary px-4 text-base font-semibold text-white">
          {t("new.openLink", { number: open.number })}
        </Link>
      </div>
    );
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setPending(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/stocktakes", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ categoryId: categoryId || null }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok) return router.push(`/app/stock/stocktakes/${data.id}`);
      const details = data?.error?.details;
      if (details?.reason === "STOCKTAKE_OPEN" && details.stocktakeId) {
        setError({ text: t("new.open", { number: details.number }), open: { id: details.stocktakeId, number: details.number } });
      } else {
        setError({ text: t("new.error") });
      }
    } catch {
      setError({ text: t("new.error") });
    }
    setPending(false);
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3 sm:flex-row sm:items-end">
      <label className="flex min-w-0 flex-1 flex-col gap-1 text-sm font-medium">
        {t("new.scope")}
        <select
          value={categoryId}
          onChange={(e) => setCategoryId(e.target.value)}
          disabled={pending}
          className="h-12 rounded-lg border border-input bg-background px-3 text-base"
        >
          <option value="">{t("new.all")}</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      <Button type="submit" size="lg" disabled={pending}>
        {t("new.submit")}
      </Button>
      {error && (
        <p role="alert" className="text-sm text-pos-danger sm:basis-full">
          {error.text}{" "}
          {error.open && (
            <Link href={`/app/stock/stocktakes/${error.open.id}`} className="font-semibold underline">
              {t("new.openLink", { number: error.open.number })}
            </Link>
          )}
        </p>
      )}
    </form>
  );
}
