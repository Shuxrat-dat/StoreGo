import type { QuickAddKey } from "@/lib/i18n/quickadd-messages";
import { isQuantityAllowed, moneySchema, quantitySchema } from "@/modules/catalog/schema";

// Логика панели быстрого добавления товара: проверка полей, сборка запросов и разбор того, что прислал сканер.
// Без React и сети — покрыта тестами.
const BARCODE_RE = /^[0-9A-Za-z-]{4,32}$/;

export type QuickForm = {
  barcode: string;
  name: string;
  unitId: string;
  isWeighed: boolean;
  categoryId: string;
  salePrice: string;
  costPrice: string;
  qty: string;
  minStock: string;
};

export type QuickErrors = Partial<Record<"name" | "price" | "cost" | "qty" | "minStock" | "barcode" | "unit", QuickAddKey>>;

export const emptyForm = (unitId: string): QuickForm => ({
  barcode: "",
  name: "",
  unitId,
  isWeighed: false,
  categoryId: "",
  salePrice: "",
  costPrice: "",
  qty: "",
  minStock: "0",
});

// "18 000" / "18000,5" -> "18000.5": пробелы убираются, запятая становится точкой.
export const num = (v: string): string => v.replace(/\s/g, "").replace(",", ".");

const isPositive = (v: string) => Number(v) > 0;

export function validateQuick(f: QuickForm, opts: { allowsFraction: boolean }): QuickErrors {
  const e: QuickErrors = {};
  if (!f.name.trim() || f.name.trim().length > 200) e.name = "quick.error.name";
  if (!moneySchema.safeParse(num(f.salePrice)).success) e.price = "quick.error.price";
  if (!quantitySchema.safeParse(num(f.minStock || "0")).success) e.minStock = "quick.error.minStock";
  if (f.barcode.trim() && !BARCODE_RE.test(f.barcode.trim())) e.barcode = "quick.error.barcode";
  if (f.isWeighed && !opts.allowsFraction) e.unit = "quick.error.weighedUnit";
  const qty = num(f.qty);
  if (qty) {
    if (!isQuantityAllowed(opts.allowsFraction, qty) || !isPositive(qty)) e.qty = "panel.error.qty";
    const cost = num(f.costPrice);
    if (!moneySchema.safeParse(cost).success || !isPositive(cost)) e.cost = "panel.error.cost";
  } else if (f.costPrice.trim() && !moneySchema.safeParse(num(f.costPrice)).success) {
    e.cost = "quick.error.price";
  }
  return e;
}

export function buildProductPayload(f: QuickForm) {
  const code = f.barcode.trim();
  return {
    name: f.name.trim(),
    categoryId: f.categoryId || null,
    unitId: f.unitId,
    isWeighed: f.isWeighed,
    salePrice: num(f.salePrice),
    minStock: num(f.minStock || "0"),
    barcodes: code ? [code] : [],
  };
}

// Приход создаётся, только если указано количество (закупочная цена к этому моменту уже проверена).
export function buildPurchasePayload(productId: string, f: QuickForm) {
  const qty = num(f.qty);
  if (!qty) return null;
  return { items: [{ productId, qty, unitCost: num(f.costPrice) }] };
}

// Серия оттенков: что переходит на следующий оттенок. Количество, штрихкод и фото каждый раз новые.
export const seriesCarry = ({ unitId, isWeighed, categoryId, salePrice, costPrice }: QuickForm) => ({ unitId, isWeighed, categoryId, salePrice, costPrice });
export type SeriesCarry = ReturnType<typeof seriesCarry>;

export type ReceiveForm = { qty: string; cost: string };

export function validateReceive(f: ReceiveForm, opts: { allowsFraction: boolean }): Partial<Record<"qty" | "cost", QuickAddKey>> {
  const e: Partial<Record<"qty" | "cost", QuickAddKey>> = {};
  const qty = num(f.qty);
  if (!isQuantityAllowed(opts.allowsFraction, qty) || !isPositive(qty)) e.qty = "panel.error.qty";
  const cost = num(f.cost);
  if (!moneySchema.safeParse(cost).success || !isPositive(cost)) e.cost = "panel.error.cost";
  return e;
}

export function buildReceivePayload(productId: string, f: ReceiveForm) {
  return { items: [{ productId, qty: num(f.qty), unitCost: num(f.cost) }] };
}

// Ответ общего справочника (GET /catalog/lookup, D72): unitId и categoryId уже подобраны среди единиц и категорий магазина.
export type DirectoryHit = {
  found: boolean;
  item?: { id: string; name: string; categoryName: string; unitCode: string; hasImage: boolean };
  unitId: string | null;
  categoryId: string | null;
};

// Подстановка из справочника не затирает то, что уже ввёл человек: название и категорию — только в пустые поля,
// единицу — пока стоит единица по умолчанию. Цены и остатки в справочнике не хранятся.
export function mergeDirectory<T extends { name: string; categoryId: string; unitId: string }>(f: T, hit: DirectoryHit, defaultUnitId: string): T {
  if (!hit.found || !hit.item) return f;
  return {
    ...f,
    name: f.name.trim() ? f.name : hit.item.name,
    categoryId: f.categoryId || hit.categoryId || "",
    unitId: f.unitId === defaultUnitId && hit.unitId ? hit.unitId : f.unitId,
  };
}

// Что прислал сканер: длина кода и предупреждение, если в нём не только цифры (частая причина — русская раскладка).
export function describeScan(raw: string): { code: string; length: number; digitsOnly: boolean } {
  const code = raw.trim();
  return { code, length: code.length, digitsOnly: /^\d+$/.test(code) };
}
