"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { requestJson } from "@/components/auth/api";
import type { CategoryOption, UnitOption } from "@/components/catalog/product-form";
import { Button } from "@/components/ui/button";
import { MoneyInput } from "@/components/ui/money-input";
import { useT } from "@/lib/i18n/client";
import { quickaddTranslate, type QuickAddKey } from "@/lib/i18n/quickadd-messages";
import { supplierTranslate, type SupplierKey } from "@/lib/i18n/supplier-messages";
import { formatMoney } from "@/lib/format";
import { QuickProductDialog } from "./quick-product-dialog";
import { addScanned, isDigitBarcode, isPossibleBarcode, matchByName, type PurchaseRow, type ScanProduct } from "./scan-flow";

type SupplierOption = { id: string; name: string };
type Dialog = { name: string; barcode: string };

const inputCls =
  "h-12 w-full min-w-0 rounded-lg border border-input bg-background px-3 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50";
const SCAN_ID = "purchase-scan";

// Количество и цена вводятся как в кассе: запятая допустима, в API уходит точка.
const normalize = (v: string) => v.trim().replace(",", ".");

// Приход со сканера: код со сканера (или название) добавляет товар в список; неизвестный код предлагает создать товар.
// units === null — у пользователя нет права создавать товары (кладовщик).
export function PurchaseForm({
  products,
  suppliers,
  units,
  categories,
}: {
  products: ScanProduct[];
  suppliers: SupplierOption[];
  units: UnitOption[] | null;
  categories: CategoryOption[];
}) {
  const router = useRouter();
  const { t, unit, locale } = useT();
  const tq = (key: QuickAddKey, vars?: Record<string, string | number>) => quickaddTranslate(locale, key, vars);
  const ts = (key: SupplierKey, vars?: Record<string, string | number>) => supplierTranslate(locale, key, vars);
  const [supplierId, setSupplierId] = useState("");
  // Приход в долг (H4): неоплаченная часть и срок оплаты.
  const [debt, setDebt] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [known, setKnown] = useState<ScanProduct[]>(products);
  const [rows, setRows] = useState<PurchaseRow[]>([]);
  const [scan, setScan] = useState("");
  const [searching, setSearching] = useState(false);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [focusReq, setFocusReq] = useState<{ id: string; n: number } | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string }>();
  const [pending, setPending] = useState(false);
  const [supplierName, setSupplierName] = useState("");
  const [supplierPhone, setSupplierPhone] = useState("");

  useEffect(() => {
    if (focusReq) document.getElementById(focusReq.id)?.focus();
  }, [focusReq]);

  const focus = (id: string) => setFocusReq({ id, n: Date.now() });
  const setRow = (i: number, patch: Partial<PurchaseRow>) => setRows((cur) => cur.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  const suggestions = isDigitBarcode(scan.trim()) ? [] : matchByName(known, scan);

  function addProduct(product: ScanProduct) {
    const result = addScanned(rows, product);
    setRows(result.rows);
    setScan("");
    setMessage({ ok: true, text: tq("scan.added", { name: product.name }) });
    if (!result.isNew) return focus(SCAN_ID);
    focus(`row-${result.index}-${result.rows[result.index].qty === "" ? "qty" : "cost"}`);
  }

  function notFound(label: string, barcode: string, name: string) {
    if (units) setDialog({ name, barcode });
    else setMessage({ ok: false, text: tq("scan.notFound", { code: label }) });
  }

  // Enter в поле скана (сканер нажимает Enter после кода).
  async function onScan() {
    const raw = scan.trim();
    if (!raw) return;
    setMessage(undefined);
    if (!isDigitBarcode(raw)) {
      const byName = matchByName(known, raw);
      if (byName.length > 0) return addProduct(byName[0]);
    }
    if (isPossibleBarcode(raw)) {
      setSearching(true);
      try {
        const res = await fetch(`/api/v1/products?barcode=${encodeURIComponent(raw)}`);
        if (!res.ok) throw new Error("lookup");
        const found = (await res.json()).items?.[0] as ScanProduct | undefined;
        if (found) {
          const product = { id: found.id, name: found.name, unitCode: found.unitCode };
          setKnown((cur) => (cur.some((k) => k.id === product.id) ? cur : [...cur, product]));
          addProduct(product);
        } else {
          notFound(raw, raw, "");
        }
      } catch {
        setMessage({ ok: false, text: tq("scan.network") });
      }
      setSearching(false);
      return;
    }
    notFound(raw, "", raw);
  }

  // Сумма прихода для подсказки и кнопки «Весь приход в долг» (сервер считает её заново).
  const purchaseTotal = rows.reduce((sum, r) => {
    const q = Number(normalize(r.qty));
    const c = Number(normalize(r.unitCost));
    return Number.isFinite(q) && Number.isFinite(c) ? sum + Math.round(q * c * 100) : sum;
  }, 0);
  const totalText = `${Math.floor(purchaseTotal / 100)}.${String(purchaseTotal % 100).padStart(2, "0")}`;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const items = rows.map((r) => ({ productId: r.productId, qty: normalize(r.qty), unitCost: normalize(r.unitCost) }));
    const debtAmount = normalize(debt.replace(/\s/g, ""));
    if (items.length === 0 || items.some((i) => !i.productId || !i.qty || !i.unitCost)) {
      setMessage({ ok: false, text: t("stock.purchase.errorRows") });
      return;
    }
    setPending(true);
    setMessage(undefined);
    const res = await fetch("/api/v1/purchases", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ supplierId: supplierId || null, items, ...(debtAmount ? { debtAmount, dueDate: dueDate || null } : {}) }),
    }).catch(() => null);
    setPending(false);
    if (res?.ok) {
      const { number, debtAmount: owed } = await res.json();
      setRows([]);
      setDebt("");
      setDueDate("");
      setMessage({ ok: true, text: owed && Number(owed) > 0 ? ts("purchase.done", { number, debt: formatMoney(owed, t("money.suffix")) }) : t("stock.purchase.done", { number }) });
      router.refresh();
      focus(SCAN_ID);
      return;
    }
    const err = res ? (await res.json().catch(() => null))?.error : undefined;
    const code = err?.code;
    if (err?.details?.reason === "PURCHASE_DEBT_TOO_BIG") return setMessage({ ok: false, text: ts("purchase.err.tooBig") });
    if (err?.details?.reason === "PURCHASE_DEBT_NO_SUPPLIER") return setMessage({ ok: false, text: ts("purchase.err.noSupplier") });
    setMessage({
      ok: false,
      text: t(!res ? "error.network" : code === "VALIDATION_ERROR" ? "error.validation" : code === "FORBIDDEN" ? "error.forbidden" : "error.unknown"),
    });
  }

  async function addSupplier() {
    if (!supplierName.trim()) return;
    setPending(true);
    const result = await requestJson("POST", "suppliers", { name: supplierName, phone: supplierPhone || null });
    setPending(false);
    if (result.ok) {
      setSupplierName("");
      setSupplierPhone("");
      router.refresh();
    } else {
      setMessage({ ok: false, text: t(result.messageKey) });
    }
  }

  // Enter в полях строки не отправляет форму: возвращает фокус в поле скана для следующего товара.
  const backToScan = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") {
      e.preventDefault();
      focus(SCAN_ID);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <form onSubmit={submit} noValidate className="flex flex-col gap-4">
        <label className="flex flex-col gap-2 text-base font-medium">
          {t("stock.purchase.supplier")}
          <select value={supplierId} onChange={(e) => setSupplierId(e.target.value)} disabled={pending} className={inputCls}>
            <option value="">{t("stock.purchase.noSupplier")}</option>
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>

        <div className="flex flex-col gap-2">
          <label htmlFor={SCAN_ID} className="text-base font-medium">
            {tq("scan.label")}
          </label>
          <input
            id={SCAN_ID}
            autoFocus
            autoComplete="off"
            value={scan}
            disabled={pending || searching}
            placeholder={tq("scan.placeholder")}
            onChange={(e) => setScan(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void onScan();
              }
            }}
            className={inputCls}
          />
          <p className="text-xs text-neutral-500">{searching ? tq("scan.searching") : tq("scan.hint")}</p>
          {suggestions.length > 0 && (
            <ul className="flex flex-col divide-y rounded-lg border">
              {suggestions.map((s) => (
                <li key={s.id}>
                  <button type="button" onClick={() => addProduct(s)} className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-muted">
                    <span className="truncate">{s.name}</span>
                    <span className="shrink-0 text-sm text-neutral-500">{unit(s.unitCode)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {units && scan.trim() && !isDigitBarcode(scan.trim()) && suggestions.length === 0 && (
            <Button type="button" variant="outline" size="lg" className="h-11 self-start" onClick={() => setDialog({ name: scan.trim(), barcode: "" })}>
              {tq("scan.create", { name: scan.trim() })}
            </Button>
          )}
        </div>

        {rows.length === 0 ? (
          <p className="text-neutral-500">{tq("scan.empty")}</p>
        ) : (
          rows.map((r, i) => {
            const p = known.find((x) => x.id === r.productId);
            return (
              <div key={r.productId} className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_120px_140px_auto] sm:items-end">
                <div className="flex flex-col gap-1">
                  <span className="text-sm font-medium">{t("stock.purchase.product")}</span>
                  <span className="flex h-12 items-center truncate text-base font-medium">{p?.name}</span>
                </div>
                <label className="flex flex-col gap-1 text-sm font-medium">
                  {t("stock.purchase.qty")}
                  {p ? ` (${unit(p.unitCode)})` : ""}
                  <input
                    id={`row-${i}-qty`}
                    inputMode="decimal"
                    value={r.qty}
                    onChange={(e) => setRow(i, { qty: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        focus(`row-${i}-cost`);
                      }
                    }}
                    disabled={pending}
                    className={inputCls}
                  />
                </label>
                <label className="flex flex-col gap-1 text-sm font-medium">
                  {t("stock.purchase.unitCost")}
                  <MoneyInput
                    bare
                    id={`row-${i}-cost`}
                    value={r.unitCost}
                    onValueChange={(v) => setRow(i, { unitCost: v })}
                    onKeyDown={backToScan}
                    disabled={pending}
                    className={inputCls}
                  />
                </label>
                <Button
                  type="button"
                  variant="outline"
                  size="lg"
                  className="h-12"
                  disabled={pending}
                  onClick={() => setRows((cur) => cur.filter((_, idx) => idx !== i))}
                  aria-label={t("stock.purchase.removeRow")}
                >
                  ×
                </Button>
              </div>
            );
          })
        )}

        {supplierId && rows.length > 0 && (
          <div className="flex flex-col gap-2 rounded-lg border border-pos-line p-3">
            <p className="text-sm text-pos-muted">{ts("purchase.total", { sum: formatMoney(totalText, t("money.suffix")) })}</p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_auto_180px] sm:items-end">
              <label className="flex flex-col gap-1 text-sm font-medium">
                {ts("purchase.debt")}
                <MoneyInput bare value={debt} onValueChange={setDebt} disabled={pending} className={inputCls} />
              </label>
              <Button type="button" variant="outline" size="lg" className="h-12" disabled={pending} onClick={() => setDebt(totalText.replace(/\.00$/, ""))}>
                {ts("purchase.debtAll")}
              </Button>
              <label className="flex flex-col gap-1 text-sm font-medium">
                {ts("purchase.dueDate")}
                <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} disabled={pending || !debt.trim()} className={inputCls} />
              </label>
            </div>
            <p className="text-xs text-pos-muted">{ts("purchase.debtHint")}</p>
          </div>
        )}

        <div className="flex flex-wrap gap-2">
          <Button type="submit" size="lg" className="h-12" disabled={pending || rows.length === 0}>
            {t("stock.purchase.submit")}
          </Button>
        </div>
        {message && (
          <p role={message.ok ? "status" : "alert"} className={message.ok ? "text-green-700" : "text-red-600"}>
            {message.text}
          </p>
        )}
      </form>

      <details className="rounded-lg bg-neutral-50 p-3">
        <summary className="cursor-pointer text-sm font-medium">{t("stock.supplier.new")}</summary>
        <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-[1fr_180px_auto] sm:items-end">
          <label className="flex flex-col gap-1 text-sm font-medium">
            {t("stock.supplier.name")}
            <input value={supplierName} onChange={(e) => setSupplierName(e.target.value)} disabled={pending} className={inputCls} />
          </label>
          <label className="flex flex-col gap-1 text-sm font-medium">
            {t("stock.supplier.phone")}
            <input value={supplierPhone} onChange={(e) => setSupplierPhone(e.target.value)} disabled={pending} className={inputCls} />
          </label>
          <Button type="button" size="lg" variant="outline" className="h-12" disabled={pending} onClick={addSupplier}>
            {t("stock.supplier.add")}
          </Button>
        </div>
      </details>

      {dialog && units && (
        <QuickProductDialog
          units={units}
          categories={categories}
          initialName={dialog.name}
          initialBarcode={dialog.barcode}
          onClose={() => {
            setDialog(null);
            focus(SCAN_ID);
          }}
          onCreated={(product) => {
            setKnown((cur) => [...cur, product]);
            setDialog(null);
            addProduct(product);
          }}
        />
      )}
    </div>
  );
}
