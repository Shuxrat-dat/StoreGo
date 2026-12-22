import { createHash } from "node:crypto";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { hashToken } from "@/modules/auth/service";
import { catalogToCsv } from "@/modules/catalog/csv";
import { readRows, MAX_IMPORT_BYTES, MAX_IMPORT_ROWS } from "@/modules/catalog/import-parse";
import { processProductImage } from "@/modules/catalog/image-service";

// Общий справочник товаров, сторона администратора продукта (B1, D72). Таблица catalog_directory без tenant_id, у pos_app прав на неё нет:
// все обращения идут только через функции базы admin_catalog_*, которые сами проверяют сессию администратора.
export const CATALOG_PAGE_SIZE = 50;
export const CATALOG_STATUSES = ["APPROVED", "PENDING", "REJECTED"] as const;
export type CatalogStatus = (typeof CATALOG_STATUSES)[number];

const barcode = z.string().trim().regex(/^[0-9A-Za-z-]{4,32}$/, "Barcode must be 4-32 characters: digits, letters, hyphen");
const name = z.string().trim().min(1, "Name is required").max(200);
const category = z.string().trim().max(100);
const unitCode = z.string().trim().toLowerCase().regex(/^[a-z]{1,10}$/, "Unit must be a short code such as pcs, kg, l");

export const createCatalogItemSchema = z.object({
  barcode,
  name,
  category: category.default(""),
  unitCode: unitCode.default("pcs"),
  status: z.enum(CATALOG_STATUSES).default("APPROVED"),
});

export const updateCatalogItemSchema = z
  .object({ barcode: barcode.optional(), name: name.optional(), category: category.optional(), unitCode: unitCode.optional(), status: z.enum(CATALOG_STATUSES).optional() })
  .refine((v) => Object.values(v).some((x) => x !== undefined), "Nothing to update");

const emptyToUndefined = (v: unknown) => (v === "" || v === null ? undefined : v);
export const listCatalogSchema = z.object({
  status: z.preprocess(emptyToUndefined, z.enum(CATALOG_STATUSES).optional()),
  q: z.preprocess(emptyToUndefined, z.string().trim().max(100).optional()),
  page: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(100000).default(1)),
});

const idSchema = z.uuid();

type ItemRow = { id: string; barcode: string; name: string; category: string; unit_code: string; status: string; source: string; has_image: boolean; updated_at: Date };

const toDto = (r: ItemRow) => ({
  id: r.id,
  barcode: r.barcode,
  name: r.name,
  category: r.category,
  unitCode: r.unit_code,
  status: r.status as CatalogStatus,
  source: r.source,
  hasImage: r.has_image,
  updatedAt: r.updated_at.toISOString(),
});
export type CatalogItemDto = ReturnType<typeof toDto>;

function tokenHash(token: string | undefined): string {
  if (!token) throw new AppError("UNAUTHENTICATED", "Not authenticated");
  return hashToken(token);
}

// Ошибки функций базы (RAISE EXCEPTION) превращаются в коды API.
function mapDbError(e: unknown): never {
  const message = e instanceof Error ? e.message : "";
  if (message.includes("ADMIN_UNAUTHENTICATED")) throw new AppError("UNAUTHENTICATED", "Not authenticated");
  if (message.includes("CATALOG_NOT_FOUND")) throw new AppError("NOT_FOUND", "Catalog item not found");
  if (message.includes("CATALOG_BARCODE_TAKEN")) throw new AppError("CONFLICT", "Barcode is already in the directory", { reason: "BARCODE_TAKEN" });
  throw e;
}

const escapeLike = (v: string) => v.replace(/[\\%_]/g, (c) => `\\${c}`);

export async function listCatalog(token: string | undefined, raw: unknown) {
  const hash = tokenHash(token);
  const input = listCatalogSchema.parse(raw);
  const pattern = input.q ? `%${escapeLike(input.q)}%` : null;
  try {
    const rows = await prisma.$queryRaw<(ItemRow & { total: bigint })[]>`
      SELECT * FROM admin_catalog_list(${hash}, ${input.status ?? null}::text, ${pattern}::text, ${CATALOG_PAGE_SIZE}::int, ${(input.page - 1) * CATALOG_PAGE_SIZE}::int)`;
    const counts = Object.fromEntries(CATALOG_STATUSES.map((s) => [s, 0])) as Record<CatalogStatus, number>;
    for (const c of await prisma.$queryRaw<{ status: string; total: bigint }[]>`SELECT * FROM admin_catalog_counts(${hash})`) {
      if (c.status in counts) counts[c.status as CatalogStatus] = Number(c.total);
    }
    return { items: rows.map(toDto), total: rows.length > 0 ? Number(rows[0].total) : 0, page: input.page, pageSize: CATALOG_PAGE_SIZE, counts };
  } catch (e) {
    return mapDbError(e);
  }
}

// Существующие категории справочника с числом записей (подсказки в быстром вводе, B1c).
export async function listCatalogCategories(token: string | undefined) {
  const hash = tokenHash(token);
  try {
    const rows = await prisma.$queryRaw<{ category: string; total: bigint }[]>`SELECT * FROM admin_catalog_categories(${hash})`;
    return { items: rows.map((r) => ({ category: r.category, total: Number(r.total) })) };
  } catch (e) {
    return mapDbError(e);
  }
}

export async function createCatalogItem(token: string | undefined, raw: unknown) {
  const hash = tokenHash(token);
  const input = createCatalogItemSchema.parse(raw);
  try {
    const rows = await prisma.$queryRaw<ItemRow[]>`
      SELECT * FROM admin_catalog_save(${hash}, NULL::uuid, ${input.barcode}, ${input.name}, ${input.category}, ${input.unitCode}, ${input.status})`;
    return toDto(rows[0]);
  } catch (e) {
    return mapDbError(e);
  }
}

export async function updateCatalogItem(token: string | undefined, rawId: string, raw: unknown) {
  const hash = tokenHash(token);
  const id = idSchema.parse(rawId);
  const input = updateCatalogItemSchema.parse(raw);
  try {
    const rows = await prisma.$queryRaw<ItemRow[]>`
      SELECT * FROM admin_catalog_save(${hash}, ${id}::uuid, ${input.barcode ?? null}::text, ${input.name ?? null}::text, ${input.category ?? null}::text, ${input.unitCode ?? null}::text, ${input.status ?? null}::text)`;
    return toDto(rows[0]);
  } catch (e) {
    return mapDbError(e);
  }
}

export async function deleteCatalogItem(token: string | undefined, rawId: string) {
  const hash = tokenHash(token);
  const id = idSchema.parse(rawId);
  try {
    const rows = await prisma.$queryRaw<{ deleted: boolean }[]>`SELECT admin_catalog_delete(${hash}, ${id}::uuid) AS deleted`;
    if (!rows[0]?.deleted) throw new AppError("NOT_FOUND", "Catalog item not found");
    return { id };
  } catch (e) {
    if (e instanceof AppError) throw e;
    return mapDbError(e);
  }
}

// Фото записи: загрузка проходит ту же обработку, что фото товара (тип по содержимому, до 800 px, WebP без метаданных).
export async function setCatalogImage(token: string | undefined, rawId: string, file: { bytes: Uint8Array }) {
  const hash = tokenHash(token);
  const id = idSchema.parse(rawId);
  const image = await processProductImage(file.bytes);
  const sha = createHash("sha256").update(image.data).digest("hex");
  try {
    const rows = await prisma.$queryRaw<{ ok: boolean }[]>`
      SELECT admin_catalog_set_image(${hash}, ${id}::uuid, ${Buffer.from(image.data)}::bytea, ${image.width}::int, ${image.height}::int, ${sha}) AS ok`;
    if (!rows[0]?.ok) throw new AppError("NOT_FOUND", "Catalog item not found");
    return { id, width: image.width, height: image.height, byteSize: image.data.byteLength };
  } catch (e) {
    if (e instanceof AppError) throw e;
    return mapDbError(e);
  }
}

export async function clearCatalogImage(token: string | undefined, rawId: string) {
  const hash = tokenHash(token);
  const id = idSchema.parse(rawId);
  try {
    const rows = await prisma.$queryRaw<{ ok: boolean }[]>`SELECT admin_catalog_clear_image(${hash}, ${id}::uuid) AS ok`;
    if (!rows[0]?.ok) throw new AppError("NOT_FOUND", "Catalog item not found");
    return { id };
  } catch (e) {
    if (e instanceof AppError) throw e;
    return mapDbError(e);
  }
}

export async function getCatalogImage(token: string | undefined, rawId: string) {
  const hash = tokenHash(token);
  const id = idSchema.parse(rawId);
  try {
    const rows = await prisma.$queryRaw<{ content_type: string; data: Buffer; sha256: string }[]>`SELECT * FROM admin_catalog_image(${hash}, ${id}::uuid)`;
    if (!rows[0]) throw new AppError("NOT_FOUND", "Image not found");
    return { contentType: rows[0].content_type, data: rows[0].data, sha256: rows[0].sha256 };
  } catch (e) {
    if (e instanceof AppError) throw e;
    return mapDbError(e);
  }
}

// Единицы из файла: русские и узбекские названия приводятся к кодам справочника; незнакомое — ошибка строки.
const UNIT_ALIASES: Record<string, string> = { "шт": "pcs", "шт.": "pcs", "dona": "pcs", "pcs": "pcs", "кг": "kg", "kg": "kg", "л": "l", "литр": "l", "litr": "l", "l": "l" };

export type ImportError = { row: number; message: string };

// Разбор файла (CSV или XLSX): обязательные колонки barcode и name; category и unit — по желанию. Ошибочные строки не мешают остальным.
export async function parseCatalogFile(fileName: string, bytes: Uint8Array) {
  if (bytes.byteLength > MAX_IMPORT_BYTES) throw new AppError("VALIDATION_ERROR", "File is too large (max 5 MB)", { reason: "too_large" });
  const rows = await readRows(fileName, bytes, ["barcode", "name"]);
  if (rows.length > MAX_IMPORT_ROWS) throw new AppError("VALIDATION_ERROR", `Too many rows (max ${MAX_IMPORT_ROWS})`, { reason: "too_many_rows" });
  const valid: { barcode: string; name: string; category: string; unit: string }[] = [];
  const errors: ImportError[] = [];
  const seen = new Set<string>();
  for (const r of rows) {
    const code = (r.cells.barcode ?? "").trim();
    const parsed = barcode.safeParse(code);
    const nameParsed = name.safeParse(r.cells.name ?? "");
    const cat = category.safeParse(r.cells.category ?? "");
    const unitText = (r.cells.unit ?? "").trim().toLowerCase();
    const unit = unitText ? (UNIT_ALIASES[unitText] ?? null) : "pcs";
    if (!parsed.success) errors.push({ row: r.row, message: "barcode_invalid" });
    else if (!nameParsed.success) errors.push({ row: r.row, message: "name_invalid" });
    else if (!cat.success) errors.push({ row: r.row, message: "category_invalid" });
    else if (!unit) errors.push({ row: r.row, message: "unit_invalid" });
    else if (seen.has(parsed.data)) errors.push({ row: r.row, message: "duplicate_in_file" });
    else {
      seen.add(parsed.data);
      valid.push({ barcode: parsed.data, name: nameParsed.data, category: cat.data, unit });
    }
  }
  return { valid, errors, total: rows.length };
}

// Выгрузка справочника в CSV тех же колонок, что принимает загрузка (barcode, name, category, unit): перенос в другую установку.
// Фото в файл не входят. Только одобренные записи (APPROVED), как и создаёт быстрый ввод.

export async function exportCatalogCsv(token: string | undefined) {
  const hash = tokenHash(token);
  const items: ReturnType<typeof toDto>[] = [];
  try {
    for (let page = 0; page < 100000; page++) {
      const rows = await prisma.$queryRaw<ItemRow[]>`
        SELECT * FROM admin_catalog_list(${hash}, 'APPROVED'::text, NULL::text, ${CATALOG_PAGE_SIZE}::int, ${page * CATALOG_PAGE_SIZE}::int)`;
      items.push(...rows.map(toDto));
      if (rows.length < CATALOG_PAGE_SIZE) break;
    }
  } catch (e) {
    return mapDbError(e);
  }
  return catalogToCsv(items);
}

const IMPORT_CHUNK = 500;

export async function importCatalog(token: string | undefined, file: { name: string; bytes: Uint8Array }) {
  const hash = tokenHash(token);
  const parsed = await parseCatalogFile(file.name, file.bytes);
  let created = 0;
  let updated = 0;
  try {
    for (let i = 0; i < parsed.valid.length; i += IMPORT_CHUNK) {
      const chunk = JSON.stringify(parsed.valid.slice(i, i + IMPORT_CHUNK));
      const rows = await prisma.$queryRaw<{ created: number; updated: number }[]>`SELECT * FROM admin_catalog_import(${hash}, ${chunk}::jsonb)`;
      created += rows[0]?.created ?? 0;
      updated += rows[0]?.updated ?? 0;
    }
  } catch (e) {
    return mapDbError(e);
  }
  return { total: parsed.total, created, updated, errors: parsed.errors };
}
