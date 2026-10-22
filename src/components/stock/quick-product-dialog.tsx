"use client";

import { useState } from "react";
import type { CategoryOption, UnitOption } from "@/components/catalog/product-form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/lib/i18n/client";
import { quickaddTranslate, type QuickAddKey } from "@/lib/i18n/quickadd-messages";
import { moneySchema, quantitySchema } from "@/modules/catalog/schema";

export type CreatedProduct = { id: string; name: string; unitCode: string };

const BARCODE_RE = /^[0-9A-Za-z-]{4,32}$/;
type Errors = Partial<Record<"name" | "price" | "minStock" | "barcode" | "unit" | "form", QuickAddKey>>;

const selectCls =
  "h-10 w-full rounded-lg border border-input bg-background px-2.5 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

// Быстрое создание товара прямо из прихода: название, единица, цена продажи, минимальный остаток, штрихкод.
export function QuickProductDialog({
  units,
  categories,
  initialName,
  initialBarcode,
  onClose,
  onCreated,
}: {
  units: UnitOption[];
  categories: CategoryOption[];
  initialName: string;
  initialBarcode: string;
  onClose: () => void;
  onCreated: (product: CreatedProduct) => void;
}) {
  const { locale, unit } = useT();
  const tq = (key: QuickAddKey, vars?: Record<string, string | number>) => quickaddTranslate(locale, key, vars);
  const [name, setName] = useState(initialName);
  const [categoryId, setCategoryId] = useState("");
  const [unitId, setUnitId] = useState(units.find((u) => u.code === "pcs")?.id ?? units[0]?.id ?? "");
  const [isWeighed, setIsWeighed] = useState(false);
  const [price, setPrice] = useState("");
  const [minStock, setMinStock] = useState("0");
  const [barcode, setBarcode] = useState(initialBarcode);
  const [errors, setErrors] = useState<Errors>({});
  const [pending, setPending] = useState(false);

  const selectedUnit = units.find((u) => u.id === unitId);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const code = barcode.trim();
    const next: Errors = {};
    if (!name.trim()) next.name = "quick.error.name";
    if (!moneySchema.safeParse(price.trim().replace(",", ".")).success) next.price = "quick.error.price";
    if (!quantitySchema.safeParse(minStock.trim().replace(",", ".")).success) next.minStock = "quick.error.minStock";
    if (code && !BARCODE_RE.test(code)) next.barcode = "quick.error.barcode";
    if (isWeighed && !selectedUnit?.allowsFraction) next.unit = "quick.error.weighedUnit";
    setErrors(next);
    if (Object.keys(next).length > 0) return;

    setPending(true);
    try {
      const res = await fetch("/api/v1/products", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          categoryId: categoryId || null,
          unitId,
          isWeighed,
          salePrice: price.trim().replace(",", "."),
          minStock: minStock.trim().replace(",", "."),
          barcodes: code ? [code] : [],
        }),
      });
      if (res.ok) {
        const created = (await res.json()) as CreatedProduct;
        onCreated({ id: created.id, name: created.name, unitCode: created.unitCode });
        return;
      }
      const data = await res.json().catch(() => null);
      const errCode: string | undefined = data?.error?.code;
      setErrors({
        form: errCode === "CONFLICT" ? "quick.error.taken" : errCode === "FORBIDDEN" ? "quick.error.forbidden" : "quick.error.generic",
      });
    } catch {
      setErrors({ form: "quick.error.network" });
    }
    setPending(false);
  }

  const field = (id: string, label: string, value: string, set: (v: string) => void, err?: QuickAddKey, extra?: React.ComponentProps<typeof Input>) => (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} value={value} disabled={pending} aria-invalid={err ? true : undefined} onChange={(e) => set(e.target.value)} {...extra} />
      {err && <p className="text-sm text-red-600">{tq(err)}</p>}
    </div>
  );

  return (
    <div className="fixed inset-0 z-20 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-label={tq("quick.title")}>
      <form onSubmit={submit} noValidate className="flex max-h-full w-full max-w-md flex-col gap-3 overflow-y-auto rounded-xl bg-background p-5 shadow-xl">
        <h2 className="text-xl font-semibold">{tq("quick.title")}</h2>
        {field("quick-name", tq("quick.name"), name, setName, errors.name, { autoFocus: !initialName })}

        <div className="grid grid-cols-2 gap-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="quick-unit">{tq("quick.unit")}</Label>
            <select id="quick-unit" value={unitId} disabled={pending} onChange={(e) => setUnitId(e.target.value)} className={selectCls}>
              {units.map((u) => (
                <option key={u.id} value={u.id}>
                  {unit(u.code)}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="quick-category">{tq("quick.category")}</Label>
            <select id="quick-category" value={categoryId} disabled={pending} onChange={(e) => setCategoryId(e.target.value)} className={selectCls}>
              <option value="">{tq("quick.categoryNone")}</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
        </div>
        {selectedUnit?.allowsFraction && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={isWeighed} disabled={pending} onChange={(e) => setIsWeighed(e.target.checked)} className="size-4" />
            {tq("quick.weighed")}
          </label>
        )}
        {errors.unit && <p className="text-sm text-red-600">{tq(errors.unit)}</p>}

        <div className="grid grid-cols-2 gap-3">
          {field("quick-price", tq("quick.price"), price, setPrice, errors.price, { inputMode: "decimal", autoFocus: !!initialName })}
          {field("quick-min", tq("quick.minStock"), minStock, setMinStock, errors.minStock, { inputMode: "decimal" })}
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="quick-barcode">{tq("quick.barcode")}</Label>
          <Input
            id="quick-barcode"
            value={barcode}
            disabled={pending}
            aria-invalid={errors.barcode ? true : undefined}
            onChange={(e) => setBarcode(e.target.value)}
            onKeyDown={(e) => {
              // Enter сканера не должен отправлять форму: переходим к цене.
              if (e.key === "Enter") {
                e.preventDefault();
                document.getElementById("quick-price")?.focus();
              }
            }}
          />
          <p className="text-xs text-neutral-500">{tq("quick.barcodeHint")}</p>
          {errors.barcode && <p className="text-sm text-red-600">{tq(errors.barcode)}</p>}
        </div>

        {errors.form && (
          <p role="alert" className="text-sm text-red-600">
            {tq(errors.form)}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" size="lg" variant="outline" disabled={pending} onClick={onClose}>
            {tq("quick.cancel")}
          </Button>
          <Button type="submit" size="lg" disabled={pending}>
            {tq("quick.create")}
          </Button>
        </div>
      </form>
    </div>
  );
}
