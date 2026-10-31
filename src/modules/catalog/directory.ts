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

// Подсказку просят те, кто заводит товары: владелец и администратор (каталог) и кладовщик (приход).
export async function lookupDirectory(actor: CurrentUser, rawBarcode: unknown): Promise<DirectoryLookup> {
  if (!can(actor, "catalog.edit") && !can(actor, "stock.manage")) throw new AppError("FORBIDDEN", "Forbidden");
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
