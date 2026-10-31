import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { assertCan } from "@/lib/permissions";
import { withTenant } from "@/lib/tenant-context";
import type { CurrentUser } from "@/modules/auth/service";

// Готовая база товаров (B4, D75): владелец загружает в свой каталог одобренные записи общего справочника. Цены в справочнике нет, поэтому
// товары создаются с ценой 0 («цена не указана»): касса их не продаёт, пока владелец не задаст цену. Фото не копируются.
// Существующие у магазина штрихкоды пропускаются (не дублируются и не перезаписываются), повторная загрузка добавляет только новое.
const PAGE_SIZE = 500;
const MAX_TOTAL = 20_000;
// Одна загрузка на магазин одновременно (процесс один; двойное нажатие не должно удвоить работу и нагрузку).
const running = new Set<string>();

type BaseRow = { barcode: string; name: string; category: string; unit_code: string };

export type BaseImportResult = { added: number; skippedExisting: number; skippedUnit: number; total: number; truncated: boolean };

// Сколько записей справочника доступно для загрузки (одобренные).
export async function getBaseInfo(actor: CurrentUser): Promise<{ available: number }> {
  assertCan(actor, "catalog.edit");
  const rows = await prisma.$queryRaw<{ count: bigint }[]>`SELECT catalog_base_count() AS count`;
  return { available: Number(rows[0]?.count ?? 0) };
}

export async function importBase(actor: CurrentUser): Promise<BaseImportResult> {
  assertCan(actor, "catalog.edit");
  if (running.has(actor.tenantId)) throw new AppError("CONFLICT", "Base import is already running", { reason: "IMPORT_RUNNING" });
  running.add(actor.tenantId);
  const result: BaseImportResult = { added: 0, skippedExisting: 0, skippedUnit: 0, total: 0, truncated: false };
  try {
    let after: string | null = null;
    for (;;) {
      const rows: BaseRow[] = await prisma.$queryRaw<BaseRow[]>`SELECT * FROM catalog_base_page(${after}::text, ${PAGE_SIZE}::int)`;
      if (rows.length === 0) break;
      after = rows[rows.length - 1].barcode;
      result.total += rows.length;

      await withTenant(actor.tenantId, async (tx) => {
        const existing = new Set((await tx.barcode.findMany({ where: { code: { in: rows.map((r) => r.barcode) } }, select: { code: true } })).map((b) => b.code));
        const fresh = rows.filter((r) => !existing.has(r.barcode));
        result.skippedExisting += rows.length - fresh.length;
        if (fresh.length === 0) return;

        const units = new Map((await tx.unit.findMany({ select: { id: true, code: true } })).map((u) => [u.code, u.id]));
        const categories = new Map((await tx.category.findMany({ select: { id: true, name: true } })).map((c) => [c.name.trim().toLowerCase(), c.id]));
        const created: { id: string; code: string; name: string; categoryId: string | null; unitId: string }[] = [];
        for (const row of fresh) {
          const unitId = units.get(row.unit_code);
          if (!unitId) {
            result.skippedUnit += 1;
            continue;
          }
          let categoryId: string | null = null;
          const categoryName = row.category.trim();
          if (categoryName) {
            const key = categoryName.toLowerCase();
            categoryId = categories.get(key) ?? null;
            if (!categoryId) {
              categoryId = (await tx.category.create({ data: { tenantId: actor.tenantId, name: categoryName }, select: { id: true } })).id;
              categories.set(key, categoryId);
            }
          }
          created.push({ id: randomUUID(), code: row.barcode, name: row.name, categoryId, unitId });
        }
        if (created.length === 0) return;
        await tx.product.createMany({
          data: created.map((p) => ({ id: p.id, tenantId: actor.tenantId, name: p.name, categoryId: p.categoryId, unitId: p.unitId, isWeighed: false, salePrice: 0, minStock: 0 })),
        });
        await tx.barcode.createMany({ data: created.map((p) => ({ tenantId: actor.tenantId, productId: p.id, code: p.code })) });
        result.added += created.length;
      });

      if (result.total >= MAX_TOTAL) {
        result.truncated = rows.length === PAGE_SIZE;
        break;
      }
    }
    return result;
  } finally {
    running.delete(actor.tenantId);
  }
}
