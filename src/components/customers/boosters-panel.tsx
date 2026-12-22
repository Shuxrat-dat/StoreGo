"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/page";
import type { Locale } from "@/lib/i18n/config";
import { customersTranslate, type CustomersKey } from "@/lib/i18n/customers-messages";

export type BoosterRow = {
  id: string;
  title: string;
  multiplier: string;
  startsOn: string;
  endsOn: string;
  isActive: boolean;
  status: "ACTIVE" | "SCHEDULED" | "EXPIRED" | "OFF";
  products: { id: string; name: string }[];
};
export type ProductOption = { id: string; name: string };

type Message = { ok: boolean; text: string };
const fmtDate = (iso: string) => iso.split("-").reverse().join(".");
const fmtMultiplier = (m: string) => `×${m.replace(/\.0$/, "").replace(".", ",")}`;

// Ускорители монет (K2b): список со статусом, создание, правка, включение и выключение. Права проверяет сервер (только владелец).
export function BoostersPanel({ locale, boosters, products }: { locale: Locale; boosters: BoosterRow[]; products: ProductOption[] }) {
  const router = useRouter();
  const t = (key: CustomersKey, vars?: Record<string, string | number>) => customersTranslate(locale, key, vars);
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [message, setMessage] = useState<Message | null>(null);
  const [pending, setPending] = useState(false);

  async function send(method: "POST" | "PATCH", url: string, body: unknown): Promise<boolean> {
    setPending(true);
    setMessage(null);
    try {
      const res = await fetch(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      if (res.ok) {
        setMessage({ ok: true, text: t("boosters.saved") });
        router.refresh();
        setPending(false);
        return true;
      }
      const error = (await res.json().catch(() => null))?.error;
      const text = res.status >= 500 ? t("error.generic") : error?.code === "FORBIDDEN" ? t("error.forbidden") : String(error?.message ?? "").includes("End date") ? t("boosters.errDates") : t("boosters.err");
      setMessage({ ok: false, text });
    } catch {
      setMessage({ ok: false, text: t("error.network") });
    }
    setPending(false);
    return false;
  }

  return (
    <div className="flex flex-col gap-4">
      {editing === null && (
        <div>
          <Button type="button" size="lg" onClick={() => { setMessage(null); setEditing("new"); }}>
            {t("boosters.new")}
          </Button>
        </div>
      )}
      {editing === "new" && (
        <BoosterForm
          key="new"
          locale={locale}
          products={products}
          pending={pending}
          onCancel={() => setEditing(null)}
          onSubmit={async (body) => {
            if (await send("POST", "/api/v1/loyalty/boosters", body)) setEditing(null);
          }}
        />
      )}
      {message && (
        <p role={message.ok ? "status" : "alert"} className={`rounded-md p-3 text-sm ${message.ok ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-700"}`}>
          {message.text}
        </p>
      )}
      {boosters.length === 0 && editing !== "new" ? (
        <p className="text-sm text-pos-muted">{t("boosters.empty")}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {boosters.map((b) => (
            <li key={b.id} className="rounded-xl border border-pos-line p-4">
              {editing === b.id ? (
                <BoosterForm
                  locale={locale}
                  products={products}
                  initial={b}
                  pending={pending}
                  onCancel={() => setEditing(null)}
                  onSubmit={async (body) => {
                    if (await send("PATCH", `/api/v1/loyalty/boosters/${b.id}`, body)) setEditing(null);
                  }}
                />
              ) : (
                <div className="flex flex-col gap-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="font-semibold">{b.title}</span> <span className="font-bold text-pos-primary">{fmtMultiplier(b.multiplier)}</span>
                    </div>
                    <Badge>{t(`boosters.status.${b.status}` as CustomersKey)}</Badge>
                  </div>
                  <p className="text-sm text-pos-muted">
                    {fmtDate(b.startsOn)} — {fmtDate(b.endsOn)} · {t("boosters.row.products", { n: b.products.length })}
                  </p>
                  <p className="line-clamp-2 text-sm">{b.products.map((p) => p.name).join(", ")}</p>
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" variant="outline" disabled={pending} onClick={() => { setMessage(null); setEditing(b.id); }}>
                      {t("boosters.edit")}
                    </Button>
                    <Button type="button" variant="outline" disabled={pending} onClick={() => void send("PATCH", `/api/v1/loyalty/boosters/${b.id}`, { isActive: !b.isActive })}>
                      {b.isActive ? t("boosters.off") : t("boosters.on")}
                    </Button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function BoosterForm({
  locale,
  products,
  initial,
  pending,
  onCancel,
  onSubmit,
}: {
  locale: Locale;
  products: ProductOption[];
  initial?: BoosterRow;
  pending: boolean;
  onCancel: () => void;
  onSubmit: (body: { title: string; multiplier: string; startsOn: string; endsOn: string; productIds: string[] }) => void;
}) {
  const t = (key: CustomersKey, vars?: Record<string, string | number>) => customersTranslate(locale, key, vars);
  const [title, setTitle] = useState(initial?.title ?? "");
  const [multiplier, setMultiplier] = useState(initial ? initial.multiplier.replace(".", ",") : "2");
  const [startsOn, setStartsOn] = useState(initial?.startsOn ?? "");
  const [endsOn, setEndsOn] = useState(initial?.endsOn ?? "");
  const [selected, setSelected] = useState<Set<string>>(new Set(initial?.products.map((p) => p.id) ?? []));
  const [query, setQuery] = useState("");
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? products.filter((p) => p.name.toLowerCase().includes(q)) : products;
  }, [products, query]);
  const toggle = (id: string) =>
    setSelected((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <form
      className="flex flex-col gap-3"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit({ title, multiplier: multiplier.replace(",", "."), startsOn, endsOn, productIds: [...selected] });
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5 sm:col-span-2">
          <Label htmlFor="booster-title">{t("boosters.field.title")}</Label>
          <Input id="booster-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={100} disabled={pending} autoComplete="off" />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="booster-mult">{t("boosters.field.multiplier")}</Label>
          <Input id="booster-mult" value={multiplier} onChange={(e) => setMultiplier(e.target.value)} inputMode="decimal" disabled={pending} autoComplete="off" />
        </div>
        <div />
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="booster-from">{t("boosters.field.from")}</Label>
          <Input id="booster-from" type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} disabled={pending} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="booster-to">{t("boosters.field.to")}</Label>
          <Input id="booster-to" type="date" value={endsOn} onChange={(e) => setEndsOn(e.target.value)} disabled={pending} />
        </div>
      </div>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">
          {t("boosters.field.products")} · {t("boosters.products.selected", { n: selected.size })}
        </legend>
        <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("boosters.products.search")} aria-label={t("boosters.products.search")} autoComplete="off" />
        <ul className="max-h-56 overflow-y-auto rounded-lg border border-pos-line">
          {shown.map((p) => (
            <li key={p.id}>
              <label className="flex min-h-11 cursor-pointer items-center gap-3 px-3 py-1.5 hover:bg-pos-tint">
                <input type="checkbox" checked={selected.has(p.id)} onChange={() => toggle(p.id)} disabled={pending} className="size-5" />
                <span className="text-sm">{p.name}</span>
              </label>
            </li>
          ))}
        </ul>
      </fieldset>

      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="lg" disabled={pending}>
          {initial ? t("boosters.save") : t("boosters.create")}
        </Button>
        <Button type="button" size="lg" variant="outline" disabled={pending} onClick={onCancel}>
          {t("boosters.cancel")}
        </Button>
      </div>
    </form>
  );
}
