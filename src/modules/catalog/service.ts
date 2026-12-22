import type { Prisma } from "@/generated/prisma/client";
import { AppError } from "@/lib/errors";
import { assertCan, can } from "@/lib/permissions";
import { withTenant, type TenantTx } from "@/lib/tenant-context";
import { recordAudit } from "@/modules/audit/service";
import { tryEnqueueEvent } from "@/modules/notifications/events";
import type { CurrentUser } from "@/modules/auth/service";
import { LOCALES } from "@/lib/i18n/config";
import { unitLabel } from "@/lib/i18n/messages";
import { MAX_IMPORT_BYTES, parseRow, readRows } from "./import-parse";
import { autoPiecePrice } from "./package-price";
import { findCategory, findProduct, findUnit, listCategories, listUnits, productSelect } from "./queries";
import {
  addBarcodeSchema,
  createCategorySchema,
  createProductSchema,
  createUnitSchema,
  idParamSchema,
  isQuantityAllowed,
  listProductsSchema,
  updateProductSchema,
} from "./schema";

type Money = { toFixed(digits: number): string };
type ProductRow = {
  id: string;
  name: string;
  categoryId: string | null;
  unitId: string;
  isWeighed: boolean;
  plu: string | null;
  salePrice: Money;
  salePriceAuto: boolean;
  minStock: Money;
  avgCost?: Money;
  isActive: boolean;
  archivedAt: Date | null;
  imageUrl: string | null;
  unit: { code: string; allowsFraction: boolean };
  barcodes: { code: string }[];
  packages: { id: string; name: string; qty: Money; salePrice: Money; barcodes: { code: string }[] }[];
};

// avgCost появляется в ответе только если он был выбран из БД (право cost.view).
function toProductDto(row: ProductRow) {
  return {
    id: row.id,
    name: row.name,
    categoryId: row.categoryId,
    unitId: row.unitId,
    unitCode: row.unit.code,
    allowsFraction: row.unit.allowsFraction,
    isWeighed: row.isWeighed,
    plu: row.plu,
    salePrice: row.salePrice.toFixed(2),
    salePriceAuto: row.salePriceAuto,
    minStock: row.minStock.toFixed(3),
    ...(row.avgCost ? { avgCost: row.avgCost.toFixed(2) } : {}),
    isActive: row.isActive,
    archivedAt: row.archivedAt?.toISOString() ?? null,
    imageUrl: row.imageUrl,
    barcodes: row.barcodes.map((b) => b.code),
    packages: row.packages.map((p) => ({
      id: p.id,
      name: p.name,
      qty: p.qty.toFixed(3),
      salePrice: p.salePrice.toFixed(2),
      barcodes: p.barcodes.map((b) => b.code),
    })),
  };
}

const isUniqueViolation = (e: unknown) =>
  typeof e === "object" && e !== null && (e as { code?: string }).code === "P2002";

// --- Единицы и категории (OWNER, ADMIN) ---

export async function getUnits(actor: CurrentUser) {
  assertCan(actor, "catalog.edit");
  const units = await withTenant(actor.tenantId, listUnits);
  return units.map((u) => ({ id: u.id, code: u.code, allowsFraction: u.allowsFraction }));
}

export async function createUnit(actor: CurrentUser, raw: unknown) {
  assertCan(actor, "catalog.edit");
  const input = createUnitSchema.parse(raw);
  try {
    const u = await withTenant(actor.tenantId, (tx) =>
      tx.unit.create({ data: { tenantId: actor.tenantId, code: input.code, allowsFraction: input.allowsFraction } }),
    );
    return { id: u.id, code: u.code, allowsFraction: u.allowsFraction };
  } catch (e) {
    if (isUniqueViolation(e)) throw new AppError("CONFLICT", "Unit code already exists");
    throw e;
  }
}

export async function getCategories(actor: CurrentUser) {
  assertCan(actor, "catalog.edit");
  const rows = await withTenant(actor.tenantId, listCategories);
  return rows.map((c) => ({ id: c.id, name: c.name, parentId: c.parentId }));
}

export async function createCategory(actor: CurrentUser, raw: unknown) {
  assertCan(actor, "catalog.edit");
  const input = createCategorySchema.parse(raw);
  return withTenant(actor.tenantId, async (tx) => {
    if (input.parentId && !(await findCategory(tx, input.parentId))) {
      throw new AppError("VALIDATION_ERROR", "Unknown parent category");
    }
    const c = await tx.category.create({
      data: { tenantId: actor.tenantId, name: input.name, parentId: input.parentId ?? null },
    });
    return { id: c.id, name: c.name, parentId: c.parentId };
  });
}

// --- Товары ---

export async function listProducts(actor: CurrentUser, raw: unknown) {
  assertCan(actor, "catalog.view");
  const q = listProductsSchema.parse(raw);
  // search: часть названия ИЛИ точный штрихкод; barcode: только точный штрихкод.
  const where: Prisma.ProductWhereInput = {
    ...(q.search
      ? {
          OR: [
            { name: { contains: q.search, mode: "insensitive" } },
            { barcodes: { some: { code: q.search } } },
          ],
        }
      : {}),
    // Точный штрихкод ищут сканеры прихода и быстрого добавления: штрихкод упаковки сюда не попадает,
    // иначе скан пачки принимал бы одну штуку (приход упаковками — F1c).
    ...(q.barcode ? { barcodes: { some: { code: q.barcode, packageId: null } } } : {}),
    // Товары без цены (цена 0, готовая база B4).
    ...(q.noPrice ? { salePrice: { lte: 0 } } : {}),
    // Архивные товары (G2) — только по фильтру «Архив».
    archivedAt: q.archived ? { not: null } : null,
  };
  const includeCost = can(actor, "cost.view");
  const [total, rows] = await withTenant(actor.tenantId, (tx) =>
    Promise.all([
      tx.product.count({ where }),
      tx.product.findMany({
        where,
        select: productSelect(includeCost),
        orderBy: [{ name: "asc" }, { id: "asc" }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]),
  );
  return { items: rows.map((r) => toProductDto(r as ProductRow)), page: q.page, pageSize: q.pageSize, total };
}

export async function getProduct(actor: CurrentUser, rawId: unknown) {
  assertCan(actor, "catalog.view");
  const id = idParamSchema.parse(rawId);
  const includeCost = can(actor, "cost.view");
  const row = await withTenant(actor.tenantId, (tx) =>
    tx.product.findUnique({ where: { id }, select: productSelect(includeCost) }),
  );
  if (!row) throw new AppError("NOT_FOUND", "Product not found");
  return toProductDto(row as ProductRow);
}

// Код на весах бывает только у весового товара и один на организацию (own — id самого товара при правке).
async function assertPlu(tx: TenantTx, plu: string | null, isWeighed: boolean, own: string | null) {
  if (!plu) return;
  if (!isWeighed) throw new AppError("VALIDATION_ERROR", "PLU is only for weighed products", { reason: "PLU_NEEDS_WEIGHED" });
  const taken = await tx.product.findFirst({ where: { plu, ...(own ? { id: { not: own } } : {}) }, select: { id: true } });
  if (taken) throw new AppError("CONFLICT", "PLU is already used by another product", { reason: "PLU_TAKEN" });
}

export async function createProduct(actor: CurrentUser, raw: unknown) {
  assertCan(actor, "catalog.edit");
  const input = createProductSchema.parse(raw);
  const includeCost = can(actor, "cost.view");
  try {
    const row = await withTenant(actor.tenantId, async (tx) => {
      const unit = await findUnit(tx, input.unitId);
      if (!unit) throw new AppError("VALIDATION_ERROR", "Unknown unit");
      if (input.isWeighed && !unit.allowsFraction) {
        throw new AppError("VALIDATION_ERROR", "A weighed product needs a unit that allows fractions");
      }
      if (!isQuantityAllowed(unit.allowsFraction, input.minStock)) {
        throw new AppError("VALIDATION_ERROR", "Minimum stock is not allowed for the product unit");
      }
      if (input.categoryId && !(await findCategory(tx, input.categoryId))) {
        throw new AppError("VALIDATION_ERROR", "Unknown category");
      }
      await assertPlu(tx, input.plu ?? null, input.isWeighed, null);
      const created = await tx.product.create({
        data: {
          tenantId: actor.tenantId,
          name: input.name,
          categoryId: input.categoryId ?? null,
          unitId: input.unitId,
          isWeighed: input.isWeighed,
          plu: input.plu ?? null,
          salePrice: input.salePrice,
          minStock: input.minStock,
          imageUrl: input.imageUrl ?? null,
        },
      });
      await tx.barcode.createMany({
        data: input.barcodes.map((code) => ({ tenantId: actor.tenantId, productId: created.id, code })),
      });
      return tx.product.findUniqueOrThrow({ where: { id: created.id }, select: productSelect(includeCost) });
    });
    return toProductDto(row as ProductRow);
  } catch (e) {
    if (isUniqueViolation(e)) throw new AppError("CONFLICT", "Barcode already exists");
    throw e;
  }
}

export async function updateProduct(actor: CurrentUser, rawId: unknown, raw: unknown) {
  assertCan(actor, "catalog.edit");
  const id = idParamSchema.parse(rawId);
  const input = updateProductSchema.parse(raw);
  const includeCost = can(actor, "cost.view");
  // Смена цены: уведомление ставится в очередь только после успешного завершения транзакции.
  let priceChange: { name: string; from: string; to: string } | null = null;
  const row = await withTenant(actor.tenantId, async (tx) => {
    const existing = await findProduct(tx, id);
    if (!existing) throw new AppError("NOT_FOUND", "Product not found");
    // Архивный товар (G2) сначала возвращают из архива, потом правят.
    if (existing.archivedAt) throw new AppError("VALIDATION_ERROR", "Product is archived", { reason: "PRODUCT_ARCHIVED" });

    const unit = await findUnit(tx, input.unitId ?? existing.unitId);
    if (!unit) throw new AppError("VALIDATION_ERROR", "Unknown unit");
    if ((input.isWeighed ?? existing.isWeighed) && !unit.allowsFraction) {
      throw new AppError("VALIDATION_ERROR", "A weighed product needs a unit that allows fractions");
    }
    if (!isQuantityAllowed(unit.allowsFraction, input.minStock ?? existing.minStock.toFixed(3))) {
      throw new AppError("VALIDATION_ERROR", "Minimum stock is not allowed for the product unit");
    }
    if (input.categoryId && !(await findCategory(tx, input.categoryId))) {
      throw new AppError("VALIDATION_ERROR", "Unknown category");
    }
    await assertPlu(tx, input.plu !== undefined ? input.plu : existing.plu, input.isWeighed ?? existing.isWeighed, id);

    // Фасовки (F1, D87): цена вручную выключает автоматическую; автоматическая считается от упаковок.
    const { salePriceAuto, ...fields } = input;
    const data: Prisma.ProductUpdateInput = { ...fields };
    const packages = await tx.productPackage.findMany({ where: { productId: id }, select: { qty: true, salePrice: true } });
    if (packages.length && (input.isWeighed ?? existing.isWeighed)) {
      throw new AppError("VALIDATION_ERROR", "Packages are not available for weighed products", { reason: "PACKAGE_WEIGHED" });
    }
    if (packages.some((p) => !isQuantityAllowed(unit.allowsFraction, p.qty.toFixed(3)))) {
      throw new AppError("VALIDATION_ERROR", "Package quantity is not allowed for the product unit", { reason: "PACKAGE_QTY" });
    }
    if (salePriceAuto && input.salePrice !== undefined) {
      throw new AppError("VALIDATION_ERROR", "Set either a price or the automatic price", { reason: "PRICE_AUTO_CONFLICT" });
    }
    if (salePriceAuto) {
      const price = autoPiecePrice(packages);
      if (!price) throw new AppError("VALIDATION_ERROR", "Automatic price needs a package", { reason: "PRICE_AUTO_NO_PACKAGE" });
      data.salePrice = price;
      data.salePriceAuto = true;
    } else if (salePriceAuto === false || input.salePrice !== undefined) {
      data.salePriceAuto = false;
    }

    // Адрес фото из API — только демо-файл (schema.ts); загруженное фото при этом удаляется (D65).
    if (input.imageUrl !== undefined) await tx.productImage.deleteMany({ where: { productId: id } });
    const updated = await tx.product.update({ where: { id }, data, select: productSelect(includeCost) });
    if (!existing.salePrice.equals(updated.salePrice)) {
      await recordAudit(tx, actor, {
        action: "product.price",
        entity: "product",
        entityId: id,
        details: { name: existing.name, from: existing.salePrice.toFixed(2), to: updated.salePrice.toFixed(2) },
      });
      priceChange = { name: existing.name, from: existing.salePrice.toFixed(2), to: updated.salePrice.toFixed(2) };
    }
    return updated;
  });
  if (priceChange && actor.storeId) await tryEnqueueEvent(actor.tenantId, actor.storeId, { event: "price_change", ...(priceChange as { name: string; from: string; to: string }), by: actor.fullName });
  return toProductDto(row as ProductRow);
}

export async function addBarcode(actor: CurrentUser, rawId: unknown, raw: unknown) {
  assertCan(actor, "catalog.edit");
  const id = idParamSchema.parse(rawId);
  const { code } = addBarcodeSchema.parse(raw);
  try {
    await withTenant(actor.tenantId, async (tx) => {
      if (!(await findProduct(tx, id))) throw new AppError("NOT_FOUND", "Product not found");
      await tx.barcode.create({ data: { tenantId: actor.tenantId, productId: id, code } });
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new AppError("CONFLICT", "Barcode already exists");
    throw e;
  }
  return { productId: id, code };
}

// Удаление штрихкода самого товара (G1). Штрихкод упаковки удаляется в блоке «Упаковки» (packages.ts), здесь — 404.
export async function removeBarcode(actor: CurrentUser, rawId: unknown, rawCode: unknown) {
  assertCan(actor, "catalog.edit");
  const id = idParamSchema.parse(rawId);
  const { code } = addBarcodeSchema.parse({ code: rawCode });
  await withTenant(actor.tenantId, async (tx) => {
    const product = await findProduct(tx, id);
    if (!product) throw new AppError("NOT_FOUND", "Product not found");
    const { count } = await tx.barcode.deleteMany({ where: { productId: id, code, packageId: null } });
    if (!count) throw new AppError("NOT_FOUND", "Barcode not found");
    await recordAudit(tx, actor, { action: "product.barcode.delete", entity: "product", entityId: id, details: { name: product.name, code } });
  });
  return { productId: id, code };
}

// Удаление товара (G2, D90). Без истории (продаж, приходов, движений склада, ускорителей монет) — удаляется полностью
// вместе со штрихкодами, упаковками и фото (каскад в БД). С историей — в архив вместе с остатком: чеки и отчёты не меняются.
export async function deleteProduct(actor: CurrentUser, rawId: unknown): Promise<{ productId: string; result: "deleted" | "archived" }> {
  assertCan(actor, "catalog.edit");
  const id = idParamSchema.parse(rawId);
  return withTenant(actor.tenantId, async (tx) => {
    const product = await tx.product.findUnique({ where: { id }, select: { name: true, archivedAt: true } });
    if (!product) throw new AppError("NOT_FOUND", "Product not found");
    const where = { productId: id };
    const history =
      (await tx.saleItem.count({ where })) + (await tx.purchaseItem.count({ where })) + (await tx.stockMovement.count({ where })) + (await tx.coinBoosterProduct.count({ where }));
    if (history === 0) {
      await tx.stockBalance.deleteMany({ where });
      await tx.product.delete({ where: { id } });
      await recordAudit(tx, actor, { action: "product.delete", entity: "product", entityId: id, details: { name: product.name } });
      return { productId: id, result: "deleted" };
    }
    if (!product.archivedAt) {
      const stock = await tx.stockBalance.aggregate({ where, _sum: { qty: true } });
      await tx.product.update({ where: { id }, data: { archivedAt: new Date(), isActive: false } });
      await recordAudit(tx, actor, {
        action: "product.archive",
        entity: "product",
        entityId: id,
        details: { name: product.name, qty: (stock._sum.qty ?? 0).toString() },
      });
    }
    return { productId: id, result: "archived" };
  });
}

// Возврат из архива (G2): товар снова активен и виден на кассе, остаток прежний.
export async function restoreProduct(actor: CurrentUser, rawId: unknown) {
  assertCan(actor, "catalog.edit");
  const id = idParamSchema.parse(rawId);
  const includeCost = can(actor, "cost.view");
  const row = await withTenant(actor.tenantId, async (tx) => {
    const product = await tx.product.findUnique({ where: { id }, select: { name: true, archivedAt: true } });
    if (!product) throw new AppError("NOT_FOUND", "Product not found");
    if (product.archivedAt) {
      await tx.product.update({ where: { id }, data: { archivedAt: null, isActive: true } });
      await recordAudit(tx, actor, { action: "product.restore", entity: "product", entityId: id, details: { name: product.name } });
    }
    return tx.product.findUniqueOrThrow({ where: { id }, select: productSelect(includeCost) });
  });
  return toProductDto(row as ProductRow);
}

// --- Импорт каталога (CSV/XLSX) ---

export type ImportError = { row: number; code: string; message: string };
export type ImportResult = { created: number; updated: number; errors: ImportError[] };

// Каждая строка выполняется под SAVEPOINT: ошибка строки откатывает только её,
// остальные строки сохраняются. Совпадение товара — по штрихкоду (D29).
export async function importProducts(
  actor: CurrentUser,
  file: { name: string; bytes: Uint8Array },
): Promise<ImportResult> {
  assertCan(actor, "catalog.edit");
  if (file.bytes.byteLength > MAX_IMPORT_BYTES) {
    throw new AppError("VALIDATION_ERROR", "File is too large (max 5 MB)");
  }
  const rows = await readRows(file.name, file.bytes);
  const result: ImportResult = { created: 0, updated: 0, errors: [] };

  await withTenant(
    actor.tenantId,
    async (tx) => {
      // Единицы находятся по коду и по подписи на любом языке (шт, кг, dona...).
      const units = new Map<string, { id: string; allowsFraction: boolean; code: string }>();
      for (const u of await tx.unit.findMany()) {
        const info = { id: u.id, allowsFraction: u.allowsFraction, code: u.code };
        units.set(u.code.toLowerCase(), info);
        for (const locale of LOCALES) units.set(unitLabel(locale, u.code).toLowerCase(), info);
      }
      const categories = new Map<string, string>();
      for (const c of await tx.category.findMany({ orderBy: { createdAt: "asc" } })) {
        const key = c.name.toLowerCase();
        if (!categories.has(key)) categories.set(key, c.id);
      }

      for (const r of rows) {
        const fail = (code: string, message: string) => result.errors.push({ row: r.row, code, message });
        const parsed = parseRow(r.cells);
        if (!parsed.ok) {
          fail(parsed.code, parsed.message);
          continue;
        }
        const d = parsed.data;
        const unitKey = d.unit ?? (d.weighed ? "kg" : "pcs");
        const unit = units.get(unitKey);
        if (!unit) {
          fail("unit_unknown", `Unknown unit: ${unitKey}`);
          continue;
        }

        // Для штучных единиц минимальный остаток только целый (как в форме товара).
        if (d.minStock !== undefined && !isQuantityAllowed(unit.allowsFraction, d.minStock)) {
          fail("min_stock_unit", "A unit without fractions needs a whole minimum stock");
          continue;
        }

        await tx.$executeRaw`SAVEPOINT import_row`;
        let newCategoryKey: string | undefined;
        try {
          let categoryId: string | undefined;
          if (d.category) {
            const key = d.category.toLowerCase();
            categoryId = categories.get(key);
            if (!categoryId) {
              categoryId = (await tx.category.create({ data: { tenantId: actor.tenantId, name: d.category } })).id;
              categories.set(key, categoryId);
              newCategoryKey = key;
            }
          }

          const existing = d.barcode
            ? await tx.barcode.findUnique({
                where: { tenantId_code: { tenantId: actor.tenantId, code: d.barcode } },
                select: { packageId: true, product: { select: { id: true, isWeighed: true } } },
              })
            : null;
          // Штрихкод упаковки (F1): цена в файле — цена штуки, перезаписать ею товар по коду пачки нельзя.
          if (existing?.packageId) throw new AppError("VALIDATION_ERROR", "package_barcode");

          const weighed = d.weighed ?? existing?.product.isWeighed ?? false;
          if (weighed && !unit.allowsFraction) {
            throw new AppError("VALIDATION_ERROR", "weighed_unit");
          }

          if (existing) {
            await tx.product.update({
              where: { id: existing.product.id },
              data: {
                name: d.name,
                salePrice: d.price,
                unitId: unit.id,
                isWeighed: weighed,
                ...(categoryId ? { categoryId } : {}),
                ...(d.minStock !== undefined ? { minStock: d.minStock } : {}),
              },
            });
          } else {
            const product = await tx.product.create({
              data: {
                tenantId: actor.tenantId,
                name: d.name,
                salePrice: d.price,
                unitId: unit.id,
                isWeighed: weighed,
                categoryId: categoryId ?? null,
                ...(d.minStock !== undefined ? { minStock: d.minStock } : {}),
              },
            });
            if (d.barcode) {
              await tx.barcode.create({
                data: { tenantId: actor.tenantId, productId: product.id, code: d.barcode },
              });
            }
          }
          await tx.$executeRaw`RELEASE SAVEPOINT import_row`;
          if (existing) result.updated++;
          else result.created++;
        } catch (e) {
          await tx.$executeRaw`ROLLBACK TO SAVEPOINT import_row`;
          if (newCategoryKey) categories.delete(newCategoryKey);
          if (e instanceof AppError && e.message === "weighed_unit") {
            fail("weighed_unit", "A weighed product needs a unit that allows fractions");
          } else if (e instanceof AppError && e.message === "package_barcode") {
            fail("package_barcode", "The barcode belongs to a package of a product");
          } else {
            console.error(e);
            fail("save_failed", "Could not save the row");
          }
        }
      }
    },
    { timeout: 120_000 },
  );

  return result;
}
