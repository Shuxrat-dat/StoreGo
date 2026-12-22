"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { FormField } from "@/components/auth/form-field";
import { Button } from "@/components/ui/button";
import { formatMoney } from "@/lib/format";
import { useT } from "@/lib/i18n/client";
import type { MessageKey } from "@/lib/i18n/messages";
import { moneySchema, quantitySchema } from "@/modules/catalog/schema";

// Блок «Упаковки» в карточке товара (F1 шаг а, D87). Проверки повторяются на сервере (catalog/packages.ts).
export type PackageValues = { id: string; name: string; qty: string; salePrice: string; barcodes: string[] };
type Props = {
  productId: string;
  unitCode: string;
  allowsFraction: boolean;
  isWeighed: boolean;
  salePrice: string;
  salePriceAuto: boolean;
  packages: PackageValues[];
};
type Draft = { id: string | null; name: string; qty: string; salePrice: string; barcodes: string };
type Errors = Partial<Record<"name" | "qty" | "salePrice" | "barcodes" | "form", string>>;

const BARCODE_RE = /^[0-9A-Za-z-]{4,32}$/;
const EMPTY: Draft = { id: null, name: "", qty: "", salePrice: "", barcodes: "" };
const REASON_KEYS: Record<string, MessageKey> = { PACKAGE_QTY: "pack.err.qty", PACKAGE_WEIGHED: "pack.err.weighed" };

// Показ количества без лишних нулей: "76.000" → "76", "2.500" → "2,5".
const showQty = (qty: string) => (qty.includes(".") ? qty.replace(/\.?0+$/, "") : qty).replace(".", ",");
const lines = (text: string) => text.split("\n").map((l) => l.trim()).filter(Boolean);

export function ProductPackages({ productId, unitCode, allowsFraction, isWeighed, salePrice, salePriceAuto, packages }: Props) {
  const router = useRouter();
  const { t, unit } = useT();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [errors, setErrors] = useState<Errors>({});
  const [pending, setPending] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<PackageValues | null>(null);
  const money = (v: string) => formatMoney(v, t("money.suffix"));

  if (isWeighed) {
    return (
      <section className="flex flex-col gap-2" aria-labelledby="packages-title">
        <h2 id="packages-title" className="text-base font-medium">{t("pack.title")}</h2>
        <p className="text-sm text-pos-muted">{t("pack.weighedNote")}</p>
      </section>
    );
  }

  // path — часть адреса после товара ("packages", "packages/<id>"); пусто — сам товар.
  async function send(method: "POST" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<boolean> {
    setPending(true);
    setErrors({});
    try {
      const res = await fetch(`/api/v1/products/${productId}${path ? `/${path}` : ""}`, {
        method,
        headers: body === undefined ? undefined : { "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      if (res.ok) {
        router.refresh();
        setPending(false);
        return true;
      }
      const data = await res.json().catch(() => null);
      const code: string | undefined = data?.error?.code;
      const reason: string | undefined = data?.error?.details?.reason;
      if (code === "CONFLICT") setErrors({ barcodes: t("error.barcodeTaken") });
      else if (reason === "PACKAGE_QTY") setErrors({ qty: t(REASON_KEYS[reason]) });
      else if (reason && REASON_KEYS[reason]) setErrors({ form: t(REASON_KEYS[reason]) });
      else {
        const key: MessageKey =
          code === "FORBIDDEN" ? "error.forbidden" : code === "NOT_FOUND" ? "error.notFound" : code === "VALIDATION_ERROR" ? "error.validation" : "error.unknown";
        setErrors({ form: t(key) });
      }
    } catch {
      setErrors({ form: t("error.network") });
    }
    setPending(false);
    return false;
  }

  function validate(d: Draft): Errors {
    const next: Errors = {};
    if (!d.name.trim()) next.name = t("error.field.required");
    const qtyOk = quantitySchema.safeParse(d.qty).success && Number(d.qty) > 1 && (allowsFraction || !/\.\d*[1-9]/.test(d.qty));
    if (!qtyOk) next.qty = t("pack.err.qty");
    if (!moneySchema.safeParse(d.salePrice).success) next.salePrice = t("error.field.price");
    if (lines(d.barcodes).some((l) => !BARCODE_RE.test(l))) next.barcodes = t("error.field.barcode");
    return next;
  }

  async function onSave(e: React.FormEvent) {
    e.preventDefault();
    if (!draft) return;
    const next = validate(draft);
    setErrors(next);
    if (Object.keys(next).length) return;
    const body = { name: draft.name.trim(), qty: draft.qty, salePrice: draft.salePrice, barcodes: lines(draft.barcodes) };
    const ok = draft.id ? await send("PATCH", `packages/${draft.id}`, body) : await send("POST", "packages", body);
    if (ok) setDraft(null);
  }

  async function onDelete(pkg: PackageValues) {
    if (await send("DELETE", `packages/${pkg.id}`)) setConfirmDelete(null);
  }

  function startEdit(p: PackageValues) {
    setErrors({});
    setDraft({ id: p.id, name: p.name, qty: showQty(p.qty).replace(",", "."), salePrice: p.salePrice.replace(/\.00$/, ""), barcodes: p.barcodes.join("\n") });
  }

  // Самая маленькая упаковка — первая (сервер сортирует по количеству); от неё считается цена единицы.
  const smallest = packages[0];
  const calc = smallest ? `${money(smallest.salePrice)} / ${showQty(smallest.qty)} → ${money(salePrice)}` : "";

  return (
    <section className="flex flex-col gap-3" aria-labelledby="packages-title">
      <h2 id="packages-title" className="text-base font-medium">{t("pack.title")}</h2>
      <p className="text-sm text-pos-muted">{t("pack.hint", { unit: unit(unitCode) })}</p>
      <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">{t("pack.posNote")}</p>

      {packages.length === 0 ? (
        <p className="text-sm text-pos-muted">{t("pack.none")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {packages.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-input p-3">
              <div className="min-w-0 flex-1">
                <p className="text-base font-medium">{p.name}</p>
                <p className="text-sm text-pos-muted">{t("pack.line", { qty: showQty(p.qty), unit: unit(unitCode), price: money(p.salePrice) })}</p>
                {p.barcodes.length > 0 && <p className="font-mono text-xs text-pos-muted">{p.barcodes.join(", ")}</p>}
              </div>
              <Button type="button" variant="outline" disabled={pending} onClick={() => startEdit(p)}>
                {t("pack.edit")}
              </Button>
              <Button type="button" variant="outline" disabled={pending} onClick={() => setConfirmDelete(p)}>
                {t("pack.delete")}
              </Button>
            </li>
          ))}
        </ul>
      )}

      {confirmDelete && (
        <div role="alertdialog" aria-labelledby="package-delete-confirm" className="flex flex-col gap-3 rounded-md border border-amber-300 bg-amber-50 p-3">
          <p id="package-delete-confirm" className="text-base text-amber-900">{t("pack.deleteConfirm", { name: confirmDelete.name })}</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="lg" variant="destructive" disabled={pending} onClick={() => void onDelete(confirmDelete)}>
              {t("pack.deleteYes")}
            </Button>
            <Button type="button" size="lg" variant="outline" disabled={pending} onClick={() => setConfirmDelete(null)}>
              {t("pack.cancel")}
            </Button>
          </div>
        </div>
      )}

      {draft ? (
        <form onSubmit={onSave} noValidate className="flex flex-col gap-3 rounded-lg border border-input p-3">
          <FormField id="packageName" label={t("pack.name")} value={draft.name} onChange={(v) => setDraft({ ...draft, name: v })} error={errors.name} disabled={pending} />
          <FormField id="packageQty" label={t("pack.qty")} value={draft.qty} onChange={(v) => setDraft({ ...draft, qty: v.replace(",", ".") })} error={errors.qty} disabled={pending} />
          <FormField id="packagePrice" money label={t("pack.price")} value={draft.salePrice} onChange={(v) => setDraft({ ...draft, salePrice: v })} error={errors.salePrice} disabled={pending} />
          <div className="flex flex-col gap-2">
            <label htmlFor="packageBarcodes" className="text-base font-medium">{t("pack.barcodes")}</label>
            <textarea
              id="packageBarcodes"
              rows={2}
              value={draft.barcodes}
              disabled={pending}
              onChange={(e) => setDraft({ ...draft, barcodes: e.target.value })}
              className="w-full rounded-lg border border-input bg-background p-3 font-mono text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
            />
            {errors.barcodes && <p className="text-sm text-red-600">{errors.barcodes}</p>}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="lg" disabled={pending}>{t("pack.save")}</Button>
            <Button type="button" size="lg" variant="outline" disabled={pending} onClick={() => { setDraft(null); setErrors({}); }}>
              {t("pack.cancel")}
            </Button>
          </div>
        </form>
      ) : (
        <Button type="button" variant="outline" disabled={pending} onClick={() => { setErrors({}); setDraft(EMPTY); }} className="h-12 self-start text-base">
          {t("pack.add")}
        </Button>
      )}

      {packages.length > 0 && (
        <div className="flex flex-col gap-1">
          <label className="flex items-start gap-3 text-base">
            <input type="checkbox" checked={salePriceAuto} disabled={pending} onChange={(e) => void send("PATCH", "", { salePriceAuto: e.target.checked })} className="mt-1 size-5" />
            <span>
              {t("pack.auto")}
              <span className="block text-sm text-pos-muted">{salePriceAuto ? t("pack.autoHint", { calc }) : t("pack.manualHint", { price: money(salePrice) })}</span>
            </span>
          </label>
          <p className="text-sm text-pos-muted">{t("pack.stockNote")}</p>
        </div>
      )}

      {errors.form && <p role="alert" className="rounded-md bg-red-50 p-3 text-sm text-red-700">{errors.form}</p>}
    </section>
  );
}
