"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { newClientUuid } from "@/components/kassa/sale-api";
import { Button } from "@/components/ui/button";
import { useT } from "@/lib/i18n/client";
import { writeOffTranslate, type WriteOffKey } from "@/lib/i18n/writeoff-messages";
import { isDigitBarcode, isPossibleBarcode, matchByName } from "./scan-flow";
import { normalizeQty, qtyText } from "./stocktake-format";

export type WriteOffProduct = { id: string; name: string; unitCode: string; qty: string };

const REASONS = ["EXPIRED", "DAMAGED", "OWN_USE", "THEFT", "OTHER"] as const;
type Reason = (typeof REASONS)[number];
const NOTE_REQUIRED: readonly Reason[] = ["THEFT", "OTHER"];

const inputCls =
  "h-12 w-full min-w-0 rounded-lg border border-input bg-background px-3 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50";

// Списание (H3): товар сканером или по названию → количество, причина, комментарий → подтверждение. Сервер проверяет права,
// количество и комментарий ещё раз; повтор после сбоя сети с тем же clientUuid не создаст второе списание.
export function WriteOffForm({ products }: { products: WriteOffProduct[] }) {
  const router = useRouter();
  const { locale, unit } = useT();
  const t = (key: WriteOffKey, vars?: Record<string, string | number>) => writeOffTranslate(locale, key, vars);
  const scanRef = useRef<HTMLInputElement>(null);
  const uuid = useRef(newClientUuid());
  const [scan, setScan] = useState("");
  const [product, setProduct] = useState<WriteOffProduct | null>(null);
  const [qty, setQty] = useState("");
  const [reason, setReason] = useState<Reason>("EXPIRED");
  const [note, setNote] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (!product) scanRef.current?.focus();
  }, [product]);

  const touch = () => {
    uuid.current = newClientUuid();
    setConfirming(false);
    setMessage(null);
  };
  const suggestions = product || isDigitBarcode(scan.trim()) ? [] : matchByName(products, scan, 6);
  const qtyLabel = (q: string, p: WriteOffProduct) => `${qtyText(q)} ${unit(p.unitCode)}`;

  function choose(p: WriteOffProduct) {
    touch();
    setProduct(p);
    setScan("");
    setQty(p.unitCode === "pcs" ? "1" : "");
  }

  async function onScan() {
    const raw = scan.trim();
    if (!raw) return;
    setMessage(null);
    if (!isDigitBarcode(raw)) {
      const byName = matchByName(products, raw, 1);
      if (byName.length > 0) return choose(byName[0]);
    }
    if (!isPossibleBarcode(raw)) return setMessage({ ok: false, text: t("scan.notFound", { code: raw }) });
    try {
      const res = await fetch(`/api/v1/products?barcode=${encodeURIComponent(raw)}`);
      if (!res.ok) throw new Error("lookup");
      const found = (await res.json()).items?.[0] as { id: string; name: string; unitCode: string } | undefined;
      if (!found) return setMessage({ ok: false, text: t("scan.notFound", { code: raw }) });
      choose(products.find((p) => p.id === found.id) ?? { id: found.id, name: found.name, unitCode: found.unitCode, qty: "0.000" });
    } catch {
      setMessage({ ok: false, text: t("scan.network") });
    }
  }

  // Первая проверка в браузере: количество и комментарий; затем — подтверждение.
  function check(): boolean {
    const q = normalizeQty(qty);
    if (!/^\d{1,11}(\.\d{1,3})?$/.test(q) || Number(q) <= 0) {
      setMessage({ ok: false, text: t("err.qty") });
      return false;
    }
    if (NOTE_REQUIRED.includes(reason) && note.trim().length < 3) {
      setMessage({ ok: false, text: t("err.note") });
      return false;
    }
    return true;
  }

  async function submit() {
    if (!product || !check()) return;
    setPending(true);
    setMessage(null);
    try {
      const res = await fetch("/api/v1/write-offs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ clientUuid: uuid.current, productId: product.id, qty: normalizeQty(qty), reason, note: note.trim() || null }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok) {
        setMessage({ ok: true, text: t("done", { number: data.number, name: product.name, qty: qtyLabel(data.qty, product) }) });
        uuid.current = newClientUuid();
        setProduct(null);
        setQty("");
        setNote("");
        setConfirming(false);
        router.refresh();
      } else {
        const text: string = data?.error?.message ?? "";
        setMessage({ ok: false, text: t(text.includes("Note") ? "err.note" : res.status === 422 ? "err.qty" : "err.generic") });
        setConfirming(false);
      }
    } catch {
      setMessage({ ok: false, text: t("scan.network") });
    }
    setPending(false);
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-pos-muted">{t("hint")}</p>
      {!product ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void onScan();
          }}
          className="flex flex-col gap-2"
        >
          <label htmlFor="writeoff-scan" className="text-sm font-medium">
            {t("scan.label")}
          </label>
          <div className="flex gap-2">
            <input
              id="writeoff-scan"
              ref={scanRef}
              value={scan}
              onChange={(e) => setScan(e.target.value)}
              autoComplete="off"
              placeholder={t("scan.placeholder")}
              className={inputCls}
            />
            <Button type="submit" size="lg">
              {t("scan.find")}
            </Button>
          </div>
          {suggestions.length > 0 && (
            <ul className="flex flex-col rounded-lg border border-pos-line">
              {suggestions.map((p) => (
                <li key={p.id}>
                  <button type="button" onClick={() => choose(p)} className="flex min-h-11 w-full items-center px-3 text-left font-medium hover:bg-pos-tint">
                    {p.name}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </form>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (check()) setConfirming(true);
          }}
          className="flex flex-col gap-3"
        >
          <div className="flex items-start justify-between gap-2">
            <span>
              <span className="block text-lg font-semibold">{product.name}</span>
              <span className="block text-sm text-pos-muted">{t("stockNow", { qty: qtyLabel(product.qty, product) })}</span>
            </span>
            <Button type="button" variant="outline" disabled={pending} onClick={() => setProduct(null)}>
              {t("change")}
            </Button>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-sm font-medium">
              {t("qty", { unit: unit(product.unitCode) })}
              <input
                inputMode="decimal"
                value={qty}
                disabled={pending}
                onChange={(e) => {
                  touch();
                  setQty(e.target.value);
                }}
                className={`${inputCls} text-right font-semibold tabular-nums`}
              />
            </label>
            <label className="flex flex-col gap-1 text-sm font-medium">
              {t("reason")}
              <select
                value={reason}
                disabled={pending}
                onChange={(e) => {
                  touch();
                  setReason(e.target.value as Reason);
                }}
                className="h-12 rounded-lg border border-input bg-background px-3 text-base"
              >
                {REASONS.map((r) => (
                  <option key={r} value={r}>
                    {t(`reason.${r}`)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="flex flex-col gap-1 text-sm font-medium">
            {NOTE_REQUIRED.includes(reason) ? t("noteRequired") : t("note")}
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
              <p className="font-medium">{t("confirm", { name: product.name, qty: qtyLabel(normalizeQty(qty), product), reason: t(`reason.${reason}`) })}</p>
              <div className="flex gap-2">
                <Button type="button" size="lg" disabled={pending} onClick={submit}>
                  {t("confirm.yes")}
                </Button>
                <Button type="button" size="lg" variant="outline" disabled={pending} onClick={() => setConfirming(false)}>
                  {t("confirm.no")}
                </Button>
              </div>
            </div>
          ) : (
            <Button type="submit" size="lg" disabled={pending || qty.trim() === ""} className="w-fit">
              {t("submit")}
            </Button>
          )}
        </form>
      )}
      {message && (
        <p role={message.ok ? "status" : "alert"} className={`text-sm font-medium ${message.ok ? "text-pos-success" : "text-pos-danger"}`}>
          {message.text}
        </p>
      )}
    </div>
  );
}
