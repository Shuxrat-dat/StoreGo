import { createHash } from "node:crypto";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { assertCan } from "@/lib/permissions";
import { withTenant } from "@/lib/tenant-context";
import type { CurrentUser } from "@/modules/auth/service";
import { processImageFallback } from "./image-fallback";
import { findProduct } from "./queries";
import { idParamSchema } from "./schema";

// Фото товара (T28, D65): принимаем JPG/PNG/WebP до 5 МБ, тип определяем по содержимому, а не по имени файла.
// Сервер поворачивает по EXIF, уменьшает до 800 px по большей стороне и сохраняет WebP без метаданных
// (EXIF с телефона может содержать координаты GPS). Одно фото на товар, хранится в БД (попадает в pg_dump).
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_SIDE = 800;
const MAX_INPUT_PIXELS = 50_000_000;

export const productImageUrl = (imageId: string) => `/api/v1/product-images/${imageId}`;

type SourceFormat = "jpeg" | "png" | "webp" | "heic" | null;

function detectFormat(b: Uint8Array): SourceFormat {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  if (b.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((v, i) => b[i] === v)) return "png";
  const ascii = (from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
  if (b.length >= 12 && ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "webp";
  // HEIC/HEIF (фото iPhone): контейнер ISO BMFF с брендом heic/heix/mif1… — не поддерживаем, но объясняем.
  if (b.length >= 12 && ascii(4, 8) === "ftyp" && /^(hei|hev|mif|msf)/.test(ascii(8, 12))) return "heic";
  return null;
}

async function processImage(bytes: Uint8Array) {
  if (bytes.byteLength === 0) throw new AppError("VALIDATION_ERROR", "Image file is empty", { reason: "empty" });
  if (bytes.byteLength > MAX_IMAGE_BYTES) {
    throw new AppError("VALIDATION_ERROR", "Image is too large (max 5 MB)", { reason: "too_large" });
  }
  const format = detectFormat(bytes);
  if (format === "heic") {
    throw new AppError("VALIDATION_ERROR", "HEIC images are not supported, save the photo as JPG", { reason: "heic" });
  }
  if (!format) throw new AppError("VALIDATION_ERROR", "Only JPG, PNG or WebP images are allowed", { reason: "type" });
  // sharp подключается только здесь, а не при загрузке страницы: на сервере с процессором без SSE4/SIMD (виртуальный QEMU у части
  // хостингов) его бинарный модуль не загружается, и из-за верхнего import падали бы все страницы, где он упомянут (справочник, товары).
  // Если sharp не загрузился (или задан IMAGE_ENGINE=js), работает запасной путь без бинарных модулей (D108).
  let sharp: typeof import("sharp").default | null = null;
  if (process.env.IMAGE_ENGINE !== "js") {
    try {
      sharp = (await import("sharp")).default;
    } catch {
      sharp = null;
    }
  }
  if (!sharp) {
    try {
      return await processImageFallback(bytes, format, MAX_SIDE);
    } catch (e) {
      console.error("image fallback failed", e); // в журнале сервера видно причину (файл битый или не загрузился модуль)
      throw new AppError("VALIDATION_ERROR", "The image file is damaged or cannot be read", { reason: "unreadable" });
    }
  }
  try {
    const { data, info } = await sharp(bytes, { limitInputPixels: MAX_INPUT_PIXELS, failOn: "error" })
      .rotate()
      .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 80 })
      .toBuffer({ resolveWithObject: true });
    return { data: new Uint8Array(data), width: info.width, height: info.height };
  } catch {
    throw new AppError("VALIDATION_ERROR", "The image file is damaged or cannot be read", { reason: "unreadable" });
  }
}

// Та же обработка нужна фото общего справочника (админка продукта).
export const processProductImage = processImage;

type ProcessedImage = Awaited<ReturnType<typeof processImage>>;

// Сохранить уже обработанное фото товара: старое удаляется, у нового — новый id и адрес.
async function saveProductImage(actor: CurrentUser, productId: string, image: ProcessedImage) {
  const sha256 = createHash("sha256").update(image.data).digest("hex");
  return withTenant(actor.tenantId, async (tx) => {
    if (!(await findProduct(tx, productId))) throw new AppError("NOT_FOUND", "Product not found");
    await tx.productImage.deleteMany({ where: { productId } });
    const created = await tx.productImage.create({
      data: {
        tenantId: actor.tenantId,
        productId,
        contentType: "image/webp",
        data: image.data,
        byteSize: image.data.byteLength,
        width: image.width,
        height: image.height,
        sha256,
      },
      select: { id: true },
    });
    const imageUrl = productImageUrl(created.id);
    await tx.product.update({ where: { id: productId }, data: { imageUrl } });
    return { productId, imageUrl, width: image.width, height: image.height, byteSize: image.data.byteLength };
  });
}

// Загрузить или заменить фото товара.
export async function setProductImage(actor: CurrentUser, rawProductId: unknown, file: { bytes: Uint8Array }) {
  assertCan(actor, "catalog.edit");
  const productId = idParamSchema.parse(rawProductId);
  // Проверка товара до обработки: чужой или несуществующий id не тратит время на sharp.
  await withTenant(actor.tenantId, async (tx) => {
    if (!(await findProduct(tx, productId))) throw new AppError("NOT_FOUND", "Product not found");
  });
  return saveProductImage(actor, productId, await processImage(file.bytes));
}

// Взять фото из общего справочника (B1): копия попадает в карточку товара магазина, дальше фото живёт отдельно.
// Фото справочника уже обработано при загрузке (WebP до 800 px), повторная обработка не нужна.
export async function copyDirectoryImage(actor: CurrentUser, rawProductId: unknown, rawCatalogId: unknown) {
  assertCan(actor, "catalog.edit");
  const productId = idParamSchema.parse(rawProductId);
  const catalogId = z.uuid().parse(rawCatalogId);
  await withTenant(actor.tenantId, async (tx) => {
    if (!(await findProduct(tx, productId))) throw new AppError("NOT_FOUND", "Product not found");
  });
  const rows = await prisma.$queryRaw<{ data: Buffer; width: number; height: number }[]>`SELECT data, width, height FROM catalog_image(${catalogId}::uuid)`;
  if (!rows[0]) throw new AppError("NOT_FOUND", "Directory image not found");
  return saveProductImage(actor, productId, { data: Uint8Array.from(rows[0].data), width: rows[0].width, height: rows[0].height });
}

// Удалить фото товара (и загруженное, и демо-файл): у товара остаётся буква-заглушка.
export async function deleteProductImage(actor: CurrentUser, rawProductId: unknown) {
  assertCan(actor, "catalog.edit");
  const productId = idParamSchema.parse(rawProductId);
  await withTenant(actor.tenantId, async (tx) => {
    if (!(await findProduct(tx, productId))) throw new AppError("NOT_FOUND", "Product not found");
    await tx.productImage.deleteMany({ where: { productId } });
    await tx.product.update({ where: { id: productId }, data: { imageUrl: null } });
  });
  return { productId, imageUrl: null };
}

// Байты фото для показа; видят все роли с catalog.view своего магазина (RLS).
export async function getProductImage(actor: CurrentUser, rawImageId: unknown) {
  assertCan(actor, "catalog.view");
  const id = idParamSchema.parse(rawImageId);
  const row = await withTenant(actor.tenantId, (tx) =>
    tx.productImage.findUnique({ where: { id }, select: { data: true, contentType: true, sha256: true } }),
  );
  if (!row) throw new AppError("NOT_FOUND", "Image not found");
  return row;
}
