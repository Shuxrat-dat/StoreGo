import { z } from "zod";
import { prisma } from "@/lib/db";
import { can } from "@/lib/permissions";
import { AppError } from "@/lib/errors";
import { withTenant } from "@/lib/tenant-context";
import type { CurrentUser } from "@/modules/auth/service";

// Общий справочник товаров, сторона магазина (B1, D72): по штрихкоду находим одобренную запись и подбираем под неё единицу и категорию
// этого магазина. Цены в справочнике нет. Таблица справочника без tenant_id: читаем только функцией базы catalog_lookup.
const barcodeSchema = z.string().trim().regex(/^[0-9A-Za-z-]{4,32}$/, "Invalid barcode");

export type DirectoryItem = { id: string; barcode: string; name: string; categoryName: string; unitCode: string; hasImage: boolean };
export type DirectoryLookup = {
  found: boolean;
  item?: DirectoryItem;
  // Единица и категория справочника, найденные в этом магазине: единица по коду, категория по названию без учёта регистра.
  unitId: string | null;
  categoryId: string | null;
};

// Сколько предложений одного магазина может ждать проверки одновременно (D73).
export const MAX_PENDING_SUGGESTIONS = 50;

export type SuggestResult = "CREATED" | "EXISTS" | "LIMIT";

const suggestSchema = z.object({ productId: z.uuid(), barcode: barcodeSchema });

// Предложение в общий справочник (B2, D73): по кнопке, из товара магазина. Название, категорию и единицу сервер берёт из самого товара,
// штрихкод должен принадлежать этому товару. Цены, остатки и фото не уходят. Запись попадает на проверку администратору продукта.
export async function suggestDirectory(actor: CurrentUser, raw: unknown): Promise<{ result: SuggestResult }> {
  if (!can(actor, "catalog.edit")) throw new AppError("FORBIDDEN", "Forbidden");
  const input = suggestSchema.parse(raw);
  const product = await withTenant(actor.tenantId, (tx) =>
    tx.product.findFirst({
      where: { id: input.productId, barcodes: { some: { code: input.barcode } } },
      select: { name: true, category: { select: { name: true } }, unit: { select: { code: true } } },
    }),
  );
  if (!product) throw new AppError("NOT_FOUND", "Product not found");
  const unitCode = /^[a-z]{1,10}$/.test(product.unit.code) ? product.unit.code : "pcs";
  const rows = await prisma.$queryRaw<{ result: SuggestResult }[]>`
    SELECT catalog_suggest(${actor.tenantId}::uuid, ${input.barcode}, ${product.name.trim().slice(0, 200)}, ${(product.category?.name ?? "").trim().slice(0, 100)}, ${unitCode}, ${MAX_PENDING_SUGGESTIONS}::int) AS result`;
  return { result: rows[0].result };
}

// Подсказку просят те, кто заводит товары: владелец и администратор (каталог) и кладовщик (приход).
export async function lookupDirectory(actor: CurrentUser, rawBarcode: unknown): Promise<DirectoryLookup> {
  if (!can(actor, "catalog.edit") && !can(actor, "stock.manage") && !can(actor, "catalog.quickCreate")) throw new AppError("FORBIDDEN", "Forbidden");
  const barcode = barcodeSchema.parse(rawBarcode);
  const rows = await prisma.$queryRaw<{ id: string; barcode: string; name: string; category: string; unit_code: string; has_image: boolean }[]>`
    SELECT * FROM catalog_lookup(${barcode})`;
  const row = rows[0];
  if (!row) return { found: false, unitId: null, categoryId: null };
  const { unit, category } = await withTenant(actor.tenantId, async (tx) => ({
    unit: await tx.unit.findFirst({ where: { code: row.unit_code }, select: { id: true } }),
    category: row.category ? await tx.category.findFirst({ where: { name: { equals: row.category, mode: "insensitive" } }, select: { id: true } }) : null,
  }));
  return {
    found: true,
    item: { id: row.id, barcode: row.barcode, name: row.name, categoryName: row.category, unitCode: row.unit_code, hasImage: row.has_image },
    unitId: unit?.id ?? null,
    categoryId: category?.id ?? null,
  };
}
