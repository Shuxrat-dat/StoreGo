import { AppError } from "@/lib/errors";
import { assertCan } from "@/lib/permissions";
import { withTenant } from "@/lib/tenant-context";
import type { CurrentUser } from "@/modules/auth/service";
import type { PosProduct } from "@/modules/inventory/service";
import { allocateInternalBarcode } from "@/modules/labels/service";
import { quickCreateSchema } from "./schema";

const isUniqueViolation = (e: unknown) => typeof e === "object" && e !== null && (e as { code?: string }).code === "P2002";

// Быстрое заведение товара на кассе (решение владельца 22.12.2026: может и кассир): название + цена, единица «шт»,
// без категории, остатка и закупочной цены. Без штрихкода создаётся внутренний EAN-13.
// Штрихкод уже есть у товара без цены (цена 0, готовая база B4) — задаём ему цену и название; чужой товар с ценой не трогаем.
// Возвращает товар в том же виде, что и каталог кассы, чтобы его можно было сразу пробить.
export async function quickCreateProduct(actor: CurrentUser, raw: unknown): Promise<PosProduct> {
  assertCan(actor, "catalog.quickCreate");
  const input = quickCreateSchema.parse(raw);
  const barcode = input.barcode ?? null;
  try {
    return await withTenant(actor.tenantId, async (tx) => {
      const select = {
        id: true,
        categoryId: true,
        plu: true,
        imageUrl: true,
        name: true,
        salePrice: true,
        unit: { select: { code: true, allowsFraction: true } },
        barcodes: { where: { packageId: null }, select: { code: true } },
      } as const;

      if (barcode) {
        const hit = await tx.barcode.findFirst({
          where: { code: barcode },
          select: { packageId: true, product: { select: { id: true, isActive: true, archivedAt: true, salePrice: true } } },
        });
        if (hit) {
          const p = hit.product;
          if (hit.packageId || !p.isActive || p.archivedAt || p.salePrice.gt(0)) throw new AppError("CONFLICT", "Barcode already exists");
          const row = await tx.product.update({ where: { id: p.id }, data: { name: input.name, salePrice: input.salePrice }, select });
          return toPos(row);
        }
      }

      const unit = (await tx.unit.findFirst({ where: { code: "pcs" } })) ?? (await tx.unit.findFirst({ orderBy: { code: "asc" } }));
      if (!unit) throw new AppError("VALIDATION_ERROR", "No units configured");
      const code = barcode ?? (await allocateInternalBarcode(tx));
      const created = await tx.product.create({
        data: { tenantId: actor.tenantId, name: input.name, unitId: unit.id, salePrice: input.salePrice },
      });
      await tx.barcode.create({ data: { tenantId: actor.tenantId, productId: created.id, code } });
      return toPos(await tx.product.findUniqueOrThrow({ where: { id: created.id }, select }));
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new AppError("CONFLICT", "Barcode already exists");
    throw e;
  }
}

function toPos(row: {
  id: string;
  name: string;
  categoryId: string | null;
  plu: string | null;
  imageUrl: string | null;
  salePrice: { toFixed(digits: number): string };
  unit: { code: string; allowsFraction: boolean };
  barcodes: { code: string }[];
}): PosProduct {
  return {
    id: row.id,
    name: row.name,
    categoryId: row.categoryId,
    plu: row.plu,
    unitCode: row.unit.code,
    allowsFraction: row.unit.allowsFraction,
    salePrice: row.salePrice.toFixed(2),
    imageUrl: row.imageUrl,
    // Остаток для кассы здесь не важен: у нового товара он нулевой, а у товара без цены касса остаток не показывает до перезагрузки.
    qty: "0.000",
    barcodes: row.barcodes.map((b) => b.code),
    packages: [],
  };
}
