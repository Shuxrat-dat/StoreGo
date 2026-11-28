"use client";

import { Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { formatMoney } from "@/lib/format";
import { useT } from "@/lib/i18n/client";
import { stocktakeTranslate, type StocktakeKey } from "@/lib/i18n/stocktake-messages";
import { isDigitBarcode, isPossibleBarcode, matchByName } from "./scan-flow";
import { diffText, normalizeQty, qtyText } from "./stocktake-format";

export type StocktakeView = {
  id: string;
  number: number;
  status: "DRAFT" | "POSTED" | "CANCELLED";
  notCounted: number | null;
  items: { productId: string; name: string; unitCode: string; bookQty: string; countedQty: string; diff: string; diffCost?: string }[];
  shortageCost?: string;
  surplusCost?: string;
};
export type CountProduct = { id: string; name: string; unitCode: string; qty: string };

type Current = { product: CountProduct; qty: string };

const inputCls =
  "h-12 w-full min-w-0 rounded-lg border border-input bg-background px-3 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50";

// Экран подсчёта ревизии (H2): товар сканером или по названию → количество → «Сохранить». Сервер запоминает учётный остаток
// на момент подсчёта. Провести или отменить может владелец или администратор (canClose); сервер проверяет право ещё раз.
export function StocktakeCount({ stocktake, products, canClose }: { stocktake: StocktakeView; products: CountProduct[]; canClose: boolean }) {
  const router = useRouter();
  const { locale, unit, t: tm } = useT();
  const t = (key: StocktakeKey, vars?: Record<string, string | number>) => stocktakeTranslate(locale, key, vars);
  const money = (v: string) => formatMoney(v, tm("money.suffix"));
  const draft = stocktake.status === "DRAFT";
  const scanRef = useRef<HTMLInputElement>(null);
  const qtyRef = useRef<HTMLInputElement>(null);
  const [scan, setScan] = useState("");
  const [current, setCurrent] = useState<Current | null>(null);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirm, setConfirm] = useState<"post" | "cancel" | null>(null);

  useEffect(() => {
    if (current) qtyRef.current?.focus();
    else if (draft) scanRef.current?.focus();
  }, [current, draft]);

  const counted = new Map(stocktake.items.map((i) => [i.productId, i]));
  const suggestions = current || isDigitBarcode(scan.trim()) ? [] : matchByName(products, scan, 6);

  function choose(product: CountProduct) {
    setCurrent({ product, qty: "" });
    setScan("");
    setMessage(null);
  }

  // Enter в поле скана: сначала название, затем штрихкод (как в приходе).
  async function onScan() {
    const raw = scan.trim();
    if (!raw) return;
    setMessage(null);
    if (!isDigitBarcode(raw)) {
      const byName = matchByName(products, raw, 1);
      if (byName.length > 0) return choose(byName[0]);
    }
    if (!isPossibleBarcode(raw)) return setMessage({ ok: false, text: t("count.notFound", { code: raw }) });
    try {
      const res = await fetch(`/api/v1/products?barcode=${encodeURIComponent(raw)}`);
      if (!res.ok) throw new Error("lookup");
      const found = (await res.json()).items?.[0] as { id: string; name: string; unitCode: string } | undefined;
      if (!found) return setMessage({ ok: false, text: t("count.notFound", { code: raw }) });
      choose(products.find((p) => p.id === found.id) ?? { id: found.id, name: found.name, unitCode: found.unitCode, qty: "0.000" });
    } catch {
      setMessage({ ok: false, text: t("count.network") });
    }
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!current) return;
    const qty = normalizeQty(current.qty);
    if (!/^\d{1,11}(\.\d{1,3})?$/.test(qty)) return setMessage({ ok: false, text: t("count.err.qty") });
    setPending(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/v1/stocktakes/${stocktake.id}/items`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ productId: current.product.id, countedQty: qty }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok) {
        setMessage({ ok: true, text: t("count.saved", { name: current.product.name, qty: `${qtyText(data.countedQty)} ${unit(current.product.unitCode)}` }) });
        setCurrent(null);
        router.refresh();
      } else {
        const reason = data?.error?.details?.reason;
        const key: StocktakeKey =
          reason === "STOCKTAKE_SCOPE" ? "count.err.scope" : reason === "STOCKTAKE_CLOSED" ? "count.err.closed" : res.status === 422 ? "count.err.qty" : "count.err.generic";
        setMessage({ ok: false, text: t(key) });
      }
    } catch {
      setMessage({ ok: false, text: t("count.network") });
    }
    setPending(false);
  }

  async function call(method: "POST" | "DELETE", path: string): Promise<{ ok: boolean; data: unknown }> {
    setPending(true);
    try {
      const res = await fetch(`/api/v1/stocktakes/${stocktake.id}${path}`, { method });
      const data = await res.json().catch(() => null);
      return { ok: res.ok, data };
    } catch {
      return { ok: false, data: null };
    } finally {
      setPending(false);
    }
  }

  async function remove(productId: string) {
    const res = await call("DELETE", `/items/${productId}`);
    if (res.ok) router.refresh();
    else setMessage({ ok: false, text: t("error.generic") });
  }

  async function close(kind: "post" | "cancel") {
    setConfirm(null);
    setMessage(null);
    const res = await call("POST", kind === "post" ? "/post" : "/cancel");
    if (res.ok) {
      if (kind === "post") {
        const d = res.data as { number: number; shortageCost: string; surplusCost: string };
        setMessage({ ok: true, text: t("post.done", { number: d.number, shortage: money(d.shortageCost), surplus: money(d.surplusCost) }) });
      }
      router.refresh();
      return;
    }
    const reason = (res.data as { error?: { details?: { reason?: string } } } | null)?.error?.details?.reason;
    setMessage({ ok: false, text: t(reason === "STOCKTAKE_EMPTY" ? "post.empty" : "error.generic") });
  }

  const already = current ? counted.get(current.product.id) : undefined;

  return (
    <div className="flex flex-col gap-6">
      {draft && (
        <section className="flex flex-col gap-3 rounded-2xl border border-pos-line bg-white p-4 shadow-pos-card">
          {!current ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void onScan();
              }}
              className="flex flex-col gap-2"
            >
              <label htmlFor="stocktake-scan" className="text-sm font-medium">
                {t("count.scanLabel")}
              </label>
              <div className="flex gap-2">
                <input
                  id="stocktake-scan"
                  ref={scanRef}
                  value={scan}
                  onChange={(e) => setScan(e.target.value)}
                  autoComplete="off"
                  placeholder={t("count.scanHint")}
                  className={inputCls}
                />
                <Button type="submit" size="lg">
                  {t("count.find")}
                </Button>
              </div>
              {suggestions.length > 0 && (
                <ul className="flex flex-col rounded-lg border border-pos-line">
                  {suggestions.map((p) => (
                    <li key={p.id}>
                      <button type="button" onClick={() => choose(p)} className="flex min-h-11 w-full items-center justify-between gap-2 px-3 text-left hover:bg-pos-tint">
                        <span className="font-medium">{p.name}</span>
                        {counted.has(p.id) && <span className="text-xs text-pos-success">✓</span>}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </form>
          ) : (
            <form onSubmit={save} className="flex flex-col gap-2">
              <p className="text-lg font-semibold">{current.product.name}</p>
              <p className="text-sm text-pos-muted">{t("count.bookNow", { qty: `${qtyText(current.product.qty)} ${unit(current.product.unitCode)}` })}</p>
              {already && <p className="text-sm text-pos-warning">{t("count.already", { qty: `${qtyText(already.countedQty)} ${unit(current.product.unitCode)}` })}</p>}
              <label htmlFor="stocktake-qty" className="text-sm font-medium">
                {t("count.qtyLabel", { unit: unit(current.product.unitCode) })}
              </label>
              <input
                id="stocktake-qty"
                ref={qtyRef}
                inputMode="decimal"
                value={current.qty}
                disabled={pending}
                onChange={(e) => setCurrent({ ...current, qty: e.target.value })}
                className={`${inputCls} text-right text-xl font-semibold tabular-nums`}
              />
              <div className="flex gap-2">
                <Button type="submit" size="lg" disabled={pending || current.qty.trim() === ""}>
                  {t("count.save")}
                </Button>
                <Button type="button" size="lg" variant="outline" disabled={pending} onClick={() => setCurrent(null)}>
                  {t("count.cancel")}
                </Button>
              </div>
            </form>
          )}
          {message && (
            <p role={message.ok ? "status" : "alert"} className={`text-sm font-medium ${message.ok ? "text-pos-success" : "text-pos-danger"}`}>
              {message.text}
            </p>
          )}
        </section>
      )}
      {!draft && message && (
        <p role="status" className={`text-sm font-medium ${message.ok ? "text-pos-success" : "text-pos-danger"}`}>
          {message.text}
        </p>
      )}

      <section className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border border-pos-line bg-white p-4 shadow-pos-card">
          <p className="text-sm text-pos-muted">{t("summary.lines", { n: stocktake.items.length })}</p>
          {stocktake.notCounted !== null && <p className="mt-1 text-xs text-pos-muted">{t("summary.notCounted", { n: stocktake.notCounted })}</p>}
        </div>
        {stocktake.shortageCost !== undefined && (
          <div className="rounded-2xl border border-pos-line bg-white p-4 shadow-pos-card">
            <p className="text-sm text-pos-muted">{t("summary.shortage")}</p>
            <p className="text-xl font-bold tabular-nums text-pos-danger">{money(stocktake.shortageCost)}</p>
          </div>
        )}
        {stocktake.surplusCost !== undefined && (
          <div className="rounded-2xl border border-pos-line bg-white p-4 shadow-pos-card">
            <p className="text-sm text-pos-muted">{t("summary.surplus")}</p>
            <p className="text-xl font-bold tabular-nums text-pos-success">{money(stocktake.surplusCost)}</p>
          </div>
        )}
      </section>
      {draft && stocktake.shortageCost !== undefined && <p className="-mt-4 text-xs text-pos-muted">{t("summary.estimate")}</p>}

      <section className="rounded-2xl border border-pos-line bg-white p-4 shadow-pos-card">
        <h2 className="mb-2 text-base font-semibold">{t("table.title")}</h2>
        {stocktake.items.length === 0 ? (
          <p className="text-sm text-pos-muted">{t("table.empty")}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-pos-line">
            {stocktake.items.map((i) => {
              const d = diffText(i.diff);
              const tone = d.startsWith("−") ? "text-pos-danger" : d === "0" ? "text-pos-muted" : "text-pos-success";
              return (
                <li key={i.productId} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{i.name}</span>
                    <span className="block text-xs text-pos-muted">
                      {t("table.book")}: {qtyText(i.bookQty)} · {t("table.counted")}: {qtyText(i.countedQty)} {unit(i.unitCode)}
                    </span>
                  </span>
                  <span className={`text-right font-semibold tabular-nums ${tone}`}>
                    {d} {unit(i.unitCode)}
                    {i.diffCost !== undefined && i.diffCost !== "0.00" && <span className="block text-xs">{money(i.diffCost)}</span>}
                  </span>
                  {draft && (
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => remove(i.productId)}
                      aria-label={t("table.remove", { name: i.name })}
                      className="flex size-11 items-center justify-center rounded-lg text-pos-muted hover:bg-pos-danger-soft hover:text-pos-danger disabled:opacity-50"
                    >
                      <Trash2 className="size-4" aria-hidden />
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {draft &&
        (canClose ? (
          confirm ? (
            <section role="alertdialog" className="flex flex-col gap-3 rounded-2xl border border-pos-warning bg-pos-warning-soft p-4">
              <p className="font-medium">{t(confirm === "post" ? "post.confirm" : "cancel.confirm", { number: stocktake.number })}</p>
              <div className="flex gap-2">
                <Button type="button" size="lg" disabled={pending} onClick={() => close(confirm)}>
                  {t("confirm.yes")}
                </Button>
                <Button type="button" size="lg" variant="outline" disabled={pending} onClick={() => setConfirm(null)}>
                  {t("confirm.no")}
                </Button>
              </div>
            </section>
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="lg" disabled={pending || stocktake.items.length === 0} onClick={() => setConfirm("post")}>
                {t("post.button")}
              </Button>
              <Button type="button" size="lg" variant="outline" disabled={pending} onClick={() => setConfirm("cancel")}>
                {t("cancel.button")}
              </Button>
            </div>
          )
        ) : (
          <p className="text-sm text-pos-muted">{t("post.onlyOwner")}</p>
        ))}
    </div>
  );
}
