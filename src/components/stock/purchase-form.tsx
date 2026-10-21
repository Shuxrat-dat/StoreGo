"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { requestJson } from "@/components/auth/api";
import { Button } from "@/components/ui/button";
import { useT } from "@/lib/i18n/client";

type ProductOption = { id: string; name: string; unitCode: string };
type SupplierOption = { id: string; name: string };
type Row = { productId: string; qty: string; unitCost: string };

const EMPTY_ROW: Row = { productId: "", qty: "", unitCost: "" };
const inputCls =
  "h-12 w-full min-w-0 rounded-lg border border-input bg-background px-3 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50";

// Количество и цена вводятся как в кассе: запятая допустима, в API уходит точка.
const normalize = (v: string) => v.trim().replace(",", ".");

export function PurchaseForm({ products, suppliers }: { products: ProductOption[]; suppliers: SupplierOption[] }) {
  const router = useRouter();
  const { t, unit } = useT();
  const [supplierId, setSupplierId] = useState("");
  const [rows, setRows] = useState<Row[]>([{ ...EMPTY_ROW }]);
  const [message, setMessage] = useState<{ ok: boolean; text: string }>();
  const [pending, setPending] = useState(false);
  const [supplierName, setSupplierName] = useState("");
  const [supplierPhone, setSupplierPhone] = useState("");

  const setRow = (i: number, patch: Partial<Row>) =>
    setRows((cur) => cur.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const items = rows.map((r) => ({ productId: r.productId, qty: normalize(r.qty), unitCost: normalize(r.unitCost) }));
    if (items.some((i) => !i.productId || !i.qty || !i.unitCost)) {
      setMessage({ ok: false, text: t("stock.purchase.errorRows") });
      return;
    }
    setPending(true);
    setMessage(undefined);
    const res = await fetch("/api/v1/purchases", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ supplierId: supplierId || null, items }),
    }).catch(() => null);
    setPending(false);
    if (res?.ok) {
      const { number } = await res.json();
      setRows([{ ...EMPTY_ROW }]);
      setMessage({ ok: true, text: t("stock.purchase.done", { number }) });
      router.refresh();
      return;
    }
    const code = res ? (await res.json().catch(() => null))?.error?.code : undefined;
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

  return (
    <div className="flex flex-col gap-4 rounded-lg border p-4">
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

        {rows.map((r, i) => {
          const p = products.find((x) => x.id === r.productId);
          return (
            <div key={i} className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_120px_140px_auto] sm:items-end">
              <label className="flex flex-col gap-1 text-sm font-medium">
                {t("stock.purchase.product")}
                <select
                  value={r.productId}
                  onChange={(e) => setRow(i, { productId: e.target.value })}
                  disabled={pending}
                  className={inputCls}
                >
                  <option value="">{t("stock.purchase.choose")}</option>
                  {products.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-sm font-medium">
                {t("stock.purchase.qty")}
                {p ? ` (${unit(p.unitCode)})` : ""}
                <input inputMode="decimal" value={r.qty} onChange={(e) => setRow(i, { qty: e.target.value })} disabled={pending} className={inputCls} />
              </label>
              <label className="flex flex-col gap-1 text-sm font-medium">
                {t("stock.purchase.unitCost")}
                <input inputMode="decimal" value={r.unitCost} onChange={(e) => setRow(i, { unitCost: e.target.value })} disabled={pending} className={inputCls} />
              </label>
              <Button
                type="button"
                variant="outline"
                size="lg"
                className="h-12"
                disabled={pending || rows.length === 1}
                onClick={() => setRows((cur) => cur.filter((_, idx) => idx !== i))}
                aria-label={t("stock.purchase.removeRow")}
              >
                ×
              </Button>
            </div>
          );
        })}

        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="lg" className="h-12" disabled={pending} onClick={() => setRows((cur) => [...cur, { ...EMPTY_ROW }])}>
            {t("stock.purchase.addRow")}
          </Button>
          <Button type="submit" size="lg" className="h-12" disabled={pending}>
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
    </div>
  );
}
