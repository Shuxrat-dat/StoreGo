import { z } from "zod";
import { AppError } from "@/lib/errors";
import { assertCan } from "@/lib/permissions";
import { withTenant } from "@/lib/tenant-context";
import type { CurrentUser } from "@/modules/auth/service";
import { recordAudit } from "@/modules/audit/service";
import { MAX_PLU, RESERVED_PLU, suggestGroup, GROUPS, type PluItem } from "./weighed-plan";

// Подготовка весовых товаров: категории и номера PLU пачкой (после «ок» владельца на предпросмотр).
// Предпросмотр считает страница (weighed-plan.ts); здесь только чтение исходных данных и запись ровно показанного списка.

export type WeighedSetupData = {
  products: { id: string; name: string; categoryId: string | null; plu: string | null; price: string; suggested: string | null }[];
  categories: { id: string; name: string }[];
  takenPlu: number[]; // PLU у не весовых/архивных товаров (на случай старых данных)
};

export async function getWeighedSetup(actor: CurrentUser): Promise<WeighedSetupData> {
  assertCan(actor, "printer.manage");
  assertCan(actor, "catalog.edit");
  return withTenant(actor.tenantId, async (tx) => {
    const [products, categories, others] = await Promise.all([
      tx.product.findMany({ where: { isWeighed: true, isActive: true, archivedAt: null }, orderBy: { name: "asc" } }),
      tx.category.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
      tx.product.findMany({ where: { plu: { not: null }, OR: [{ isWeighed: false }, { isActive: false }, { archivedAt: { not: null } }] }, select: { plu: true } }),
    ]);
    return {
      products: products.map((p) => {
        const g = suggestGroup(p.name);
        return { id: p.id, name: p.name, categoryId: p.categoryId, plu: p.plu, price: p.salePrice.toFixed(2), suggested: g ? GROUPS[g] : null };
      }),
      categories,
      takenPlu: others.map((o) => Number(o.plu)).filter(Number.isInteger),
    };
  });
}

const categoriesSchema = z.object({
  rows: z
    .array(z.object({ productId: z.uuid(), categoryName: z.string().trim().min(1).max(200) }))
    .min(1)
    .max(500),
});

// Записывает категории: существующую берёт по названию (без учёта регистра), нет — создаёт. Не весовые товары не трогает.
export async function applyWeighedCategories(actor: CurrentUser, raw: unknown) {
  assertCan(actor, "catalog.edit");
  const { rows } = categoriesSchema.parse(raw);
  return withTenant(actor.tenantId, async (tx) => {
    const cats = new Map((await tx.category.findMany({ select: { id: true, name: true } })).map((c) => [c.name.toLowerCase(), c.id]));
    let created = 0;
    let updated = 0;
    for (const r of rows) {
      const product = await tx.product.findUnique({ where: { id: r.productId }, select: { isWeighed: true, categoryId: true } });
      if (!product?.isWeighed) throw new AppError("VALIDATION_ERROR", "Not a weighed product", { reason: "NOT_WEIGHED" });
      let id = cats.get(r.categoryName.toLowerCase());
      if (!id) {
        id = (await tx.category.create({ data: { tenantId: actor.tenantId, name: r.categoryName } })).id;
        cats.set(r.categoryName.toLowerCase(), id);
        created++;
      }
      if (product.categoryId !== id) {
        await tx.product.update({ where: { id: r.productId }, data: { categoryId: id } });
        updated++;
      }
    }
    await recordAudit(tx, actor, { action: "weighed.setup", entity: "product", details: { kind: "category", updated, created } });
    return { updated, created };
  });
}

const pluSchemaRows = z.object({
  rows: z.array(z.object({ productId: z.uuid(), plu: z.number().int().min(1).max(MAX_PLU) })).min(1).max(500),
});

// Записывает номера ровно из показанного списка. У товара с уже назначенным PLU номер не меняется (повторный запуск безопасен).
// Занятый другим товаром, повторяющийся или зарезервированный номер отменяет всю запись.
export async function applyWeighedPlu(actor: CurrentUser, raw: unknown) {
  assertCan(actor, "catalog.edit");
  const { rows } = pluSchemaRows.parse(raw);
  const nums = rows.map((r) => r.plu);
  if (new Set(nums).size !== nums.length) throw new AppError("VALIDATION_ERROR", "Duplicate PLU in list", { reason: "PLU_DUPLICATE" });
  if (nums.some((n) => RESERVED_PLU.includes(n))) throw new AppError("VALIDATION_ERROR", "Reserved PLU", { reason: "PLU_RESERVED" });
  return withTenant(actor.tenantId, async (tx) => {
    let assigned = 0;
    let skipped = 0;
    for (const r of rows) {
      const product = await tx.product.findUnique({ where: { id: r.productId }, select: { isWeighed: true, plu: true } });
      if (!product?.isWeighed) throw new AppError("VALIDATION_ERROR", "Not a weighed product", { reason: "NOT_WEIGHED" });
      if (product.plu) {
        skipped++;
        continue;
      }
      const plu = String(r.plu);
      const taken = await tx.product.findFirst({ where: { plu, id: { not: r.productId } }, select: { id: true } });
      if (taken) throw new AppError("CONFLICT", "PLU is already used by another product", { reason: "PLU_TAKEN", plu });
      await tx.product.update({ where: { id: r.productId }, data: { plu } });
      assigned++;
    }
    await recordAudit(tx, actor, { action: "weighed.setup", entity: "product", details: { kind: "plu", assigned, skipped } });
    return { assigned, skipped };
  });
}

// Весовые товары с PLU для шпаргалки (страница «Весовые товары: PLU» и печать на принтере этикеток).
export async function getWeighedPluList(actor: CurrentUser): Promise<PluItem[]> {
  assertCan(actor, "printer.manage");
  const rows = await withTenant(actor.tenantId, (tx) =>
    tx.product.findMany({
      where: { isWeighed: true, isActive: true, archivedAt: null, plu: { not: null } },
      select: { id: true, name: true, plu: true, salePrice: true, imageUrl: true, category: { select: { name: true } } },
    }),
  );
  return rows.map((r) => ({ id: r.id, name: r.name, plu: Number(r.plu), category: r.category?.name ?? "", price: r.salePrice.toFixed(2), imageUrl: r.imageUrl }));
}
