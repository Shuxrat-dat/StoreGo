import { randomInt } from "node:crypto";
import { AppError } from "@/lib/errors";
import { assertCan } from "@/lib/permissions";
import { withTenant, type TenantTx } from "@/lib/tenant-context";
import { ean13CheckDigit, isEan13 } from "@/lib/barcode-svg";
import { parseWeighted, weightedProfileSchema, type WeightedProfile } from "@/lib/weighted-barcode";
import { idParamSchema } from "@/modules/catalog/schema";
import type { CurrentUser } from "@/modules/auth/service";

// Этикетки на товар (E4, ответы владельца 30.11.2026): название, штрихкод товара, PLU для весов, цена за кг
// (у штучного товара — за штуку). Печать — из карточки товара через браузер на принтер этикеток (Xprinter, не проверено).

export type ProductLabel = {
  productId: string;
  // Название магазина пользователя — шапка этикетки.
  storeName: string;
  name: string;
  // Штрихкод самого товара (не упаковки); null — у товара нет штрихкода, его можно создать.
  barcode: string | null;
  plu: string | null;
  isWeighed: boolean;
  // Цена продажи за единицу товара (кг у весового, штука у штучного), 2 знака.
  price: string;
  unitCode: string;
};

// Данные для этикетки. Если штрихкодов несколько, берётся EAN-13 (его читает любой сканер), иначе первый по алфавиту.
export async function getProductLabel(actor: CurrentUser, rawId: unknown): Promise<ProductLabel> {
  assertCan(actor, "catalog.view");
  const id = idParamSchema.parse(rawId);
  const row = await withTenant(actor.tenantId, (tx) =>
    tx.product.findUnique({
      where: { id },
      select: {
        id: true,
        name: true,
        plu: true,
        isWeighed: true,
        salePrice: true,
        unit: { select: { code: true } },
        barcodes: { where: { packageId: null }, select: { code: true }, orderBy: { code: "asc" } },
      },
    }),
  );
  if (!row) throw new AppError("NOT_FOUND", "Product not found");
  const codes = row.barcodes.map((b) => b.code);
  return {
    productId: row.id,
    storeName: actor.storeName ?? "",
    name: row.name,
    barcode: codes.find(isEan13) ?? codes[0] ?? null,
    plu: row.isWeighed ? row.plu : null,
    isWeighed: row.isWeighed,
    price: row.salePrice.toFixed(2),
    unitCode: row.unit.code,
  };
}

// Префиксы внутренних кодов: 20–29 — диапазон GS1 для внутреннего использования магазином (у товаров производителей их нет).
// Сначала 29, потому что весы обычно печатают коды с 20–22 (проверить по этикеткам весов магазина).
const INTERNAL_PREFIXES = ["29", "28", "27", "26", "25", "24", "23", "22", "21", "20"];

async function scaleProfiles(tx: TenantTx): Promise<WeightedProfile[]> {
  const rows = await tx.deviceSetting.findMany({ where: { kind: "SCALE_LABEL" }, select: { config: true } });
  return rows.flatMap((r) => {
    const parsed = weightedProfileSchema.safeParse(r.config);
    return parsed.success ? [parsed.data] : [];
  });
}

// Внутренний EAN-13: префикс 20–29 + 10 случайных цифр + контрольная. Код, который касса приняла бы за весовую этикетку
// (по формату весов любой точки организации), не создаётся: иначе скан такой этикетки продал бы не тот товар.
export function makeInternalEan13(profiles: WeightedProfile[], random: (max: number) => number = randomInt): string | null {
  for (const prefix of INTERNAL_PREFIXES) {
    for (let attempt = 0; attempt < 5; attempt++) {
      let body = prefix;
      while (body.length < 12) body += String(random(10));
      const code = body + ean13CheckDigit(body);
      if (!profiles.some((p) => parseWeighted(code, p))) return code;
    }
  }
  return null;
}

// Создать штрихкод товару без штрихкода (для печати этикетки). Есть свой штрихкод — возвращается он, новый не создаётся.
export async function generateProductBarcode(actor: CurrentUser, rawId: unknown): Promise<{ productId: string; code: string; created: boolean }> {
  assertCan(actor, "catalog.edit");
  const id = idParamSchema.parse(rawId);
  return withTenant(actor.tenantId, async (tx) => {
    const product = await tx.product.findUnique({
      where: { id },
      select: { id: true, archivedAt: true, barcodes: { where: { packageId: null }, select: { code: true }, orderBy: { code: "asc" }, take: 1 } },
    });
    if (!product) throw new AppError("NOT_FOUND", "Product not found");
    if (product.barcodes[0]) return { productId: id, code: product.barcodes[0].code, created: false };
    if (product.archivedAt) throw new AppError("CONFLICT", "Product is archived", { reason: "PRODUCT_ARCHIVED" });
    const code = await allocateInternalBarcode(tx);
    await tx.barcode.create({ data: { tenantId: actor.tenantId, productId: id, code } });
    return { productId: id, code, created: true };
  });
}

// Свободный внутренний EAN-13 для нового товара (запись штрихкода делает вызывающий в той же транзакции).
// Совпадение со штрихкодом другого товара проверяем заранее: ошибка уникальности прервала бы транзакцию.
export async function allocateInternalBarcode(tx: TenantTx): Promise<string> {
  const profiles = await scaleProfiles(tx);
  for (let attempt = 0; attempt < 10; attempt++) {
    const code = makeInternalEan13(profiles);
    if (!code) break;
    if (await tx.barcode.findFirst({ where: { code }, select: { id: true } })) continue;
    return code;
  }
  throw new AppError("CONFLICT", "Could not generate a barcode", { reason: "BARCODE_GENERATION_FAILED" });
}
