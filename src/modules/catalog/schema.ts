import { z } from "zod";

// Деньги и количества передаются строками (docs/API.md), в вычислениях — только Decimal/NUMERIC.
export const moneySchema = z.string().regex(/^\d{1,12}(\.\d{1,2})?$/, "Amount must be a non-negative number with up to 2 decimals");
export const quantitySchema = z.string().regex(/^\d{1,11}(\.\d{1,3})?$/, "Quantity must be a non-negative number with up to 3 decimals");

// Дробное количество допустимо только для единиц с allows_fraction (кг, л).
export function isQuantityAllowed(allowsFraction: boolean, quantity: string): boolean {
  if (!quantitySchema.safeParse(quantity).success) return false;
  if (allowsFraction) return true;
  const fraction = quantity.split(".")[1];
  return !fraction || /^0+$/.test(fraction);
}

const name = z.string().trim().min(1).max(200);
const id = z.uuid();
export const BARCODE_PATTERN = /^[0-9A-Za-z-]{4,32}$/;
const barcodeCode = z.string().trim().regex(BARCODE_PATTERN, "Barcode must be 4-32 letters, digits or dashes");

// Код товара на весах: до 8 цифр, с ведущими нулями или без; хранится без них (000123 = 123). Ноль не бывает.
export const pluSchema = z
  .string()
  .trim()
  .regex(/^\d{1,8}$/, "PLU must be 1-8 digits")
  .transform((v) => v.replace(/^0+/, ""))
  .refine((v) => v.length > 0, "PLU must not be zero");

export const createCategorySchema =z.object({ name, parentId: id.nullish() });

export const createUnitSchema = z.object({
  code: z.string().trim().toLowerCase().regex(/^[a-z0-9_]{1,16}$/, "Unit code must be 1-16 latin letters, digits or _"),
  allowsFraction: z.boolean().default(false),
});

// Фото товара через JSON API — только демо-файл из public/products. Загруженное фото (/api/v1/product-images/<id>)
// ставит только image-service.ts (D65); CHECK в БД разрешает оба вида.
export const IMAGE_URL_PATTERN = /^\/products\/[A-Za-z0-9_-]+\.(jpg|jpeg|png|webp)$/;
const imageUrl = z.string().regex(IMAGE_URL_PATTERN, "Image must be a file in /products/");

export const createProductSchema = z.object({
  name,
  categoryId: id.nullish(),
  unitId: id,
  isWeighed: z.boolean().default(false),
  plu: pluSchema.nullish(),
  salePrice: moneySchema,
  // Минимальный остаток (0 — не контролировать); для штучных единиц — только целое.
  minStock: quantitySchema.default("0"),
  barcodes: z.array(barcodeCode).max(20).default([]),
  imageUrl: imageUrl.nullish(),
});

export const updateProductSchema = z
  .object({
    name,
    categoryId: id.nullable(),
    unitId: id,
    isWeighed: z.boolean(),
    plu: pluSchema.nullable(),
    salePrice: moneySchema,
    // true — цена штуки считается от упаковки (F1, D87); цена, заданная вручную, сбрасывает признак.
    salePriceAuto: z.boolean(),
    minStock: quantitySchema,
    isActive: z.boolean(),
    imageUrl: imageUrl.nullable(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");

export const addBarcodeSchema = z.object({ code: barcodeCode });

// Быстрое заведение товара на кассе: только название и цена (больше нуля); без штрихкода создаётся внутренний.
export const quickCreateSchema = z.object({
  name,
  salePrice: moneySchema.refine((v) => Number(v) > 0, "Price must be greater than zero"),
  barcode: barcodeCode.nullish(),
});

// Фасовка (F1, D87): «Пачка» из qty базовых единиц со своей ценой; штрихкоды упаковки — список целиком.
const packageFields = {
  name: z.string().trim().min(1).max(60),
  qty: quantitySchema,
  salePrice: moneySchema,
  barcodes: z.array(barcodeCode).max(20),
};
export const createPackageSchema = z.object({ ...packageFields, barcodes: packageFields.barcodes.default([]) });
export const updatePackageSchema = z
  .object(packageFields)
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");

export const listProductsSchema = z.object({
  search: z.string().trim().max(100).optional(),
  barcode: z.string().trim().max(32).optional(),
  noPrice: z.enum(["true"]).optional(),
  // Архив (G2): true — только архивные товары; по умолчанию архивные не показываются.
  archived: z.enum(["true"]).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
});

export const idParamSchema = id;
