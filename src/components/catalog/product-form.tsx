"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { requestJson } from "@/components/auth/api";
import { FormField } from "@/components/auth/form-field";
import { Button } from "@/components/ui/button";
import { useT } from "@/lib/i18n/client";
import { moneySchema, quantitySchema } from "@/modules/catalog/schema";
import { SelectField } from "./select-field";

export type UnitOption = { id: string; code: string; allowsFraction: boolean };
export type CategoryOption = { id: string; name: string };
export type ProductValues = {
  id: string;
  name: string;
  categoryId: string | null;
  unitId: string;
  isWeighed: boolean;
  salePrice: string;
  minStock: string;
  isActive: boolean;
  barcodes: string[];
};
export type MinStockLabels = { label: string; hint: string; error: string };

type Props = { units: UnitOption[]; categories: CategoryOption[]; product?: ProductValues; minStockLabels: MinStockLabels };
type Errors = Partial<Record<"name" | "salePrice" | "minStock" | "unitId" | "barcodes" | "newBarcode" | "form", string>>;

const BARCODE_RE = /^[0-9A-Za-z-]{4,32}$/;

export function ProductForm({ units, categories, product, minStockLabels }: Props) {
  const router = useRouter();
  const { t, unit } = useT();
  const [name, setName] = useState(product?.name ?? "");
  const [categoryId, setCategoryId] = useState(product?.categoryId ?? "");
  const [unitId, setUnitId] = useState(product?.unitId ?? units.find((u) => u.code === "pcs")?.id ?? units[0]?.id ?? "");
  const [isWeighed, setIsWeighed] = useState(product?.isWeighed ?? false);
  const [salePrice, setSalePrice] = useState(product?.salePrice ?? "");
  const [minStock, setMinStock] = useState(product?.minStock ?? "0");
  const [isActive, setIsActive] = useState(product?.isActive ?? true);
  const [barcodesText, setBarcodesText] = useState("");
  const [barcodes, setBarcodes] = useState(product?.barcodes ?? []);
  const [newBarcode, setNewBarcode] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [pending, setPending] = useState(false);

  const selectedUnit = units.find((u) => u.id === unitId);

  function validate(): Errors {
    const next: Errors = {};
    if (!name.trim()) next.name = t("error.field.required");
    if (!moneySchema.safeParse(salePrice).success) next.salePrice = t("error.field.price");
    if (!quantitySchema.safeParse(minStock).success) next.minStock = minStockLabels.error;
    if (isWeighed && !selectedUnit?.allowsFraction) next.unitId = t("error.field.weighedUnit");
    if (!product) {
      const lines = barcodesText.split("\n").map((l) => l.trim()).filter(Boolean);
      if (lines.some((l) => !BARCODE_RE.test(l))) next.barcodes = t("error.field.barcode");
    }
    return next;
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    const next = validate();
    setErrors(next);
    if (Object.keys(next).length > 0) return;

    setPending(true);
    const common = { name, categoryId: categoryId || null, unitId, isWeighed, salePrice, minStock };
    const result = product
      ? await requestJson("PATCH", `products/${product.id}`, { ...common, isActive })
      : await requestJson("POST", "products", {
          ...common,
          barcodes: barcodesText.split("\n").map((l) => l.trim()).filter(Boolean),
        });
    if (result.ok) {
      router.push("/app/products");
      router.refresh();
      return;
    }
    const message = t(result.code === "CONFLICT" ? "error.barcodeTaken" : result.messageKey);
    setErrors(result.code === "CONFLICT" ? { barcodes: message } : { form: message });
    setPending(false);
  }

  async function onAddBarcode() {
    const code = newBarcode.trim();
    if (!product) return;
    if (!BARCODE_RE.test(code)) {
      setErrors({ newBarcode: t("error.field.barcode") });
      return;
    }
    setPending(true);
    const result = await requestJson("POST", `products/${product.id}/barcodes`, { code });
    setPending(false);
    if (result.ok) {
      setBarcodes([...barcodes, code]);
      setNewBarcode("");
      setErrors({});
      router.refresh();
      return;
    }
    setErrors({ newBarcode: t(result.code === "CONFLICT" ? "error.barcodeTaken" : result.messageKey) });
  }

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
      <h1 className="text-2xl font-semibold">{t(product ? "product.edit.title" : "product.new.title")}</h1>
      <FormField id="name" label={t("product.name")} value={name} onChange={setName} error={errors.name} disabled={pending} />
      <SelectField
        id="categoryId"
        label={t("product.category")}
        value={categoryId}
        onChange={setCategoryId}
        disabled={pending}
        options={[{ value: "", label: t("product.categoryNone") }, ...categories.map((c) => ({ value: c.id, label: c.name }))]}
      />
      <SelectField
        id="unitId"
        label={t("product.unit")}
        value={unitId}
        onChange={setUnitId}
        error={errors.unitId}
        disabled={pending}
        options={units.map((u) => ({ value: u.id, label: unit(u.code) }))}
      />
      <label className="flex items-start gap-3 text-base">
        <input
          type="checkbox"
          checked={isWeighed}
          disabled={pending}
          onChange={(e) => setIsWeighed(e.target.checked)}
          className="mt-1 size-5"
        />
        <span>
          {t("product.weighed")}
          <span className="block text-sm text-neutral-500">{t("product.weighedHint")}</span>
        </span>
      </label>
      <FormField
        id="salePrice"
        money
        label={t("product.salePrice")}
        value={salePrice}
        onChange={setSalePrice}
        error={errors.salePrice}
        disabled={pending}
      />
      <FormField
        id="minStock"
        label={minStockLabels.label}
        hint={minStockLabels.hint}
        value={minStock}
        onChange={setMinStock}
        error={errors.minStock}
        disabled={pending}
      />
      {product ? (
        <div className="flex flex-col gap-2">
          <p className="text-base font-medium">{t("product.barcodesExisting")}</p>
          <ul className="flex flex-wrap gap-2">
            {barcodes.map((code) => (
              <li key={code} className="rounded-md bg-neutral-100 px-2 py-1 font-mono text-sm dark:bg-neutral-800">
                {code}
              </li>
            ))}
          </ul>
          <div
            onKeyDown={(e) => {
              // Enter сканера добавляет штрихкод к товару, а не отправляет всю форму.
              if (e.key === "Enter") {
                e.preventDefault();
                void onAddBarcode();
              }
            }}
          >
            <FormField
              id="newBarcode"
              label={t("product.barcodeNew")}
              value={newBarcode}
              onChange={setNewBarcode}
              error={errors.newBarcode}
              disabled={pending}
            />
          </div>
          <Button type="button" variant="outline" disabled={pending} onClick={onAddBarcode} className="h-12 text-base">
            {t("product.barcodeAdd")}
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <label htmlFor="barcodes" className="text-base font-medium">
            {t("product.barcodesNew")}
          </label>
          <textarea
            id="barcodes"
            rows={3}
            value={barcodesText}
            disabled={pending}
            onChange={(e) => setBarcodesText(e.target.value)}
            className="w-full rounded-lg border border-input bg-background p-3 font-mono text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
          />
          {errors.barcodes && <p className="text-sm text-red-600">{errors.barcodes}</p>}
        </div>
      )}
      {product && (
        <label className="flex items-center gap-3 text-base">
          <input type="checkbox" checked={isActive} disabled={pending} onChange={(e) => setIsActive(e.target.checked)} className="size-5" />
          {t("product.active")}
        </label>
      )}
      {errors.form && (
        <p role="alert" className="rounded-md bg-red-50 p-3 text-sm text-red-700">
          {errors.form}
        </p>
      )}
      <Button type="submit" disabled={pending} className="h-12 text-base">
        {t(product ? "product.save" : "product.create")}
      </Button>
    </form>
  );
}
