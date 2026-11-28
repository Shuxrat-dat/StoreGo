"use client";

import { X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { requestJson } from "@/components/auth/api";
import { FormField } from "@/components/auth/form-field";
import { Button } from "@/components/ui/button";
import { useT } from "@/lib/i18n/client";
import type { MessageKey } from "@/lib/i18n/messages";
import { quickaddTranslate, type QuickAddKey } from "@/lib/i18n/quickadd-messages";
import { moneySchema, quantitySchema } from "@/modules/catalog/schema";
import { copyDirectoryPhoto, fetchDirectory, suggestToDirectory } from "./directory-client";
import { mergeDirectory, type DirectoryHit } from "./quick-add-flow";
import { SelectField } from "./select-field";

export type UnitOption = { id: string; code: string; allowsFraction: boolean };
export type CategoryOption = { id: string; name: string };
export type ProductValues = {
  id: string;
  name: string;
  categoryId: string | null;
  unitId: string;
  isWeighed: boolean;
  plu?: string | null;
  salePrice: string;
  // Цена считается от упаковки (F1): без ручной правки цена в PATCH не отправляется, чтобы не выключить расчёт.
  salePriceAuto?: boolean;
  minStock: string;
  isActive: boolean;
  barcodes: string[];
};
export type MinStockLabels = { label: string; hint: string; error: string };

type Props = { units: UnitOption[]; categories: CategoryOption[]; product?: ProductValues; minStockLabels: MinStockLabels };
type Errors = Partial<Record<"name" | "salePrice" | "minStock" | "unitId" | "barcodes" | "newBarcode" | "plu" | "form", string>>;

const BARCODE_RE = /^[0-9A-Za-z-]{4,32}$/;
const PLU_RE = /^\d{1,8}$/;

export function ProductForm({ units, categories, product, minStockLabels }: Props) {
  const router = useRouter();
  const { t, unit, locale } = useT();
  const td = (key: QuickAddKey) => quickaddTranslate(locale, key);
  const [name, setName] = useState(product?.name ?? "");
  const [categoryId, setCategoryId] = useState(product?.categoryId ?? "");
  const [unitId, setUnitId] = useState(product?.unitId ?? units.find((u) => u.code === "pcs")?.id ?? units[0]?.id ?? "");
  const [isWeighed, setIsWeighed] = useState(product?.isWeighed ?? false);
  const [plu, setPlu] = useState(product?.plu ?? "");
  const [salePrice, setSalePrice] = useState(product?.salePrice ?? "");
  const [minStock, setMinStock] = useState(product?.minStock ?? "0");
  const [isActive, setIsActive] = useState(product?.isActive ?? true);
  const [barcodesText, setBarcodesText] = useState("");
  const [barcodes, setBarcodes] = useState(product?.barcodes ?? []);
  const [newBarcode, setNewBarcode] = useState("");
  // Штрихкод, который ждёт подтверждения удаления (G1).
  const [confirmCode, setConfirmCode] = useState<string | null>(null);
  const [errors, setErrors] = useState<Errors>({});
  const [pending, setPending] = useState(false);
  // Подсказка из общего справочника (D72): код, по которому искали, сама запись и согласие взять фото.
  const [dir, setDir] = useState<{ code: string; hit: DirectoryHit } | null>(null);
  const [dirNote, setDirNote] = useState<QuickAddKey | null>(null);
  const [takePhoto, setTakePhoto] = useState(true);
  const [suggestNote, setSuggestNote] = useState<QuickAddKey | null>(null);
  const defaultUnitId = units.find((u) => u.code === "pcs")?.id ?? units[0]?.id ?? "";

  const selectedUnit = units.find((u) => u.id === unitId);

  function validate(): Errors {
    const next: Errors = {};
    if (!name.trim()) next.name = t("error.field.required");
    if (!moneySchema.safeParse(salePrice).success) next.salePrice = t("error.field.price");
    if (!quantitySchema.safeParse(minStock).success) next.minStock = minStockLabels.error;
    if (isWeighed && !selectedUnit?.allowsFraction) next.unitId = t("error.field.weighedUnit");
    // Код на весах: только у весового товара, 1-8 цифр (пусто — не задан).
    if (isWeighed && plu.trim() && (!PLU_RE.test(plu.trim()) || /^0+$/.test(plu.trim()))) next.plu = t("error.field.plu");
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
    const common = { name, categoryId: categoryId || null, unitId, isWeighed, plu: isWeighed && plu.trim() ? plu.trim() : null, salePrice, minStock };
    const keepAutoPrice = product?.salePriceAuto && salePrice === product.salePrice;
    const result = product
      ? await requestJson("PATCH", `products/${product.id}`, keepAutoPrice ? { ...common, salePrice: undefined, isActive } : { ...common, isActive })
      : await requestJson("POST", "products", {
          ...common,
          barcodes: barcodesText.split("\n").map((l) => l.trim()).filter(Boolean),
        });
    if (result.ok) {
      // Фото из справочника — только если найденный код всё ещё среди штрихкодов товара. Не вышло — открываем карточку товара.
      const createdId = (result.data as { id?: string } | null | undefined)?.id;
      const codes = barcodesText.split("\n").map((l) => l.trim());
      const wantsPhoto = !product && takePhoto && !!dir?.hit.item?.hasImage && codes.includes(dir.code);
      const photoFailed = wantsPhoto && (!createdId || !(await copyDirectoryPhoto(createdId, dir!.hit.item!.id)));
      router.push(photoFailed && createdId ? `/app/products/${createdId}` : "/app/products");
      router.refresh();
      return;
    }
    if (result.reason === "PLU_TAKEN") {
      setErrors({ plu: t("error.pluTaken") });
      setPending(false);
      return;
    }
    const message = t(result.code === "CONFLICT" ? "error.barcodeTaken" : result.messageKey);
    setErrors(result.code === "CONFLICT" ? { barcodes: message } : { form: message });
    setPending(false);
  }

  // Поиск по первому штрихкоду формы; подставляет только в пустые поля.
  async function onFindDirectory() {
    const code = barcodesText.split("\n").map((l) => l.trim()).find(Boolean);
    if (!code) {
      setDirNote("dir.needBarcode");
      return;
    }
    setPending(true);
    const hit = await fetchDirectory(code);
    setPending(false);
    if (!hit) {
      setDir(null);
      setDirNote("dir.notFound");
      return;
    }
    const merged = mergeDirectory({ name, categoryId, unitId }, hit, defaultUnitId);
    setName(merged.name);
    setCategoryId(merged.categoryId);
    setUnitId(merged.unitId);
    setDir({ code, hit });
    setTakePhoto(true);
    setDirNote("dir.filled");
  }

  // Предложение существующего товара в общий справочник: по первому штрихкоду, по кнопке.
  async function onSuggest() {
    if (!product || barcodes.length === 0) return;
    setPending(true);
    const result = await suggestToDirectory(product.id, barcodes[0]);
    setPending(false);
    setSuggestNote(`dir.suggest.${result}` as QuickAddKey);
  }

  // Удаление штрихкода (G1): после подтверждения, ошибка показывается под полем нового штрихкода.
  async function onDeleteBarcode(code: string) {
    if (!product) return;
    setPending(true);
    let messageKey: MessageKey | null = null;
    try {
      const res = await fetch(`/api/v1/products/${product.id}/barcodes/${encodeURIComponent(code)}`, { method: "DELETE" });
      if (!res.ok) {
        const errCode = (await res.json().catch(() => null))?.error?.code;
        messageKey = errCode === "FORBIDDEN" ? "error.forbidden" : errCode === "NOT_FOUND" ? "error.notFound" : "error.unknown";
      }
    } catch {
      messageKey = "error.network";
    }
    setPending(false);
    setConfirmCode(null);
    if (messageKey) {
      setErrors({ newBarcode: t(messageKey) });
      return;
    }
    setBarcodes(barcodes.filter((b) => b !== code));
    setErrors({});
    router.refresh();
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
      {isWeighed && (
        <FormField
          id="plu"
          label={t("product.plu")}
          hint={t("product.pluHint")}
          value={plu}
          onChange={(v) => setPlu(v.replace(/\D/g, ""))}
          error={errors.plu}
          disabled={pending}
        />
      )}
      <FormField
        id="salePrice"
        money
        label={t("product.salePrice")}
        hint={product?.salePriceAuto ? t("product.priceAutoHint") : undefined}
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
          <ul className="flex flex-wrap gap-3 pt-2">
            {barcodes.map((code) => (
              <li key={code} className="relative rounded-md bg-neutral-100 py-2 pl-3 pr-7 font-mono text-sm dark:bg-neutral-800">
                {code}
                <button
                  type="button"
                  aria-label={t("product.barcodeDelete", { code })}
                  title={t("product.barcodeDelete", { code })}
                  disabled={pending}
                  onClick={() => setConfirmCode(code)}
                  className="absolute -right-3 -top-3 flex size-8 items-center justify-center rounded-full border border-neutral-300 bg-white text-neutral-600 shadow-sm hover:border-red-300 hover:bg-red-50 hover:text-red-700 disabled:opacity-50 dark:bg-neutral-900"
                >
                  <X className="size-4" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
          {confirmCode && (
            <div role="alertdialog" aria-labelledby="barcode-delete-confirm" className="flex flex-col gap-3 rounded-md border border-amber-300 bg-amber-50 p-3">
              <p id="barcode-delete-confirm" className="text-base text-amber-900">
                {t("product.barcodeDeleteConfirm", { code: confirmCode })}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="lg" variant="destructive" disabled={pending} onClick={() => void onDeleteBarcode(confirmCode)}>
                  {t("product.barcodeDeleteYes")}
                </Button>
                <Button type="button" size="lg" variant="outline" disabled={pending} onClick={() => setConfirmCode(null)}>
                  {t("product.barcodeDeleteNo")}
                </Button>
              </div>
            </div>
          )}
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
          {barcodes.length > 0 && (
            <div className="flex flex-col gap-1">
              <Button type="button" variant="outline" disabled={pending} onClick={onSuggest} className="h-12 self-start text-base">
                {td("dir.suggest")}
              </Button>
              <p className="text-xs text-neutral-500">{td("dir.suggest.hint")}</p>
              {suggestNote && <p role="status" className="text-sm">{td(suggestNote)}</p>}
            </div>
          )}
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
          <Button type="button" variant="outline" disabled={pending} onClick={onFindDirectory} className="h-12 self-start text-base">
            {td("dir.find")}
          </Button>
          {dirNote && <p role="status" className="text-sm text-neutral-600">{td(dirNote)}</p>}
          {dir?.hit.item?.hasImage && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={takePhoto} disabled={pending} onChange={(e) => setTakePhoto(e.target.checked)} className="size-4" />
              {td("dir.takePhoto")}
            </label>
          )}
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
