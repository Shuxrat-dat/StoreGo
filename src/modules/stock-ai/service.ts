import { createHash } from "node:crypto";
import { Prisma } from "@/generated/prisma/client";
import { AppError } from "@/lib/errors";
import { assertCan } from "@/lib/permissions";
import { withTenant } from "@/lib/tenant-context";
import type { CurrentUser } from "@/modules/auth/service";
import { recordAudit } from "@/modules/audit/service";
import { ExtractError, extractWithGemini } from "./gemini";
import { detectFileKind, MAX_FILE_BYTES, MIME, type ParsedDocument } from "./schema";
import { parseTable } from "./table";
import { checkDocument, checkItem, parseNumber } from "./validate";

// AI-приёмка (AI1): загрузка и разбор накладной. Остатки и приходы не затрагиваются.

const docSelect = {
  id: true, fileName: true, mimeType: true, fileSize: true, source: true, status: true, error: true, model: true,
  documentNumber: true, documentDate: true, supplierName: true, totalAmount: true, warnings: true, createdAt: true,
} as const;

type DocRow = Prisma.StockAiDocumentGetPayload<{ select: typeof docSelect }>;

const view = (d: DocRow) => ({
  id: d.id,
  fileName: d.fileName,
  source: d.source,
  status: d.status,
  error: d.error,
  model: d.model,
  documentNumber: d.documentNumber,
  documentDate: d.documentDate,
  supplierName: d.supplierName,
  totalAmount: d.totalAmount?.toFixed(2) ?? null,
  warnings: d.warnings as string[],
  createdAt: d.createdAt.toISOString(),
});

const money = (v: Prisma.Decimal | null) => (v ? v.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP) : null);
const qty3 = (v: Prisma.Decimal | null) => (v ? v.toDecimalPlaces(3, Prisma.Decimal.ROUND_HALF_UP) : null);

// Числа, не влезающие в NUMERIC(14,x), сохраняются как null: строка остаётся, цифру сотрудник вводит сам.
const fits = (v: Prisma.Decimal | null, int: number) => (v && v.abs().gte(new Prisma.Decimal(10).pow(int)) ? null : v);

async function extract(bytes: Uint8Array, source: string, mimeType: string): Promise<{ doc: ParsedDocument; model: string | null }> {
  if (source === "TABLE") return { doc: await parseTable(mimeType === MIME.TABLE_CSV ? "TABLE_CSV" : "TABLE_XLSX", bytes), model: null };
  return extractWithGemini(mimeType, bytes);
}

// Разбор сохранённого документа: результат (строки + предупреждения) или код ошибки в самом документе.
// Сеть и Gemini вызываются вне транзакции.
async function processDocument(actor: CurrentUser, documentId: string): Promise<void> {
  const stored = await withTenant(actor.tenantId, async (tx) => {
    const d = await tx.stockAiDocument.findUnique({ where: { id: documentId }, select: { fileData: true, source: true, mimeType: true } });
    if (!d) throw new AppError("NOT_FOUND", "Document not found");
    await tx.stockAiDocument.update({ where: { id: documentId }, data: { status: "PROCESSING", error: null } });
    return d;
  });

  let result: { doc: ParsedDocument; model: string | null } | null = null;
  let errorCode: string | null = null;
  try {
    result = await extract(stored.fileData, stored.source, stored.mimeType);
  } catch (e) {
    errorCode = e instanceof ExtractError ? e.code : "READ_FAILED";
    if (!(e instanceof ExtractError)) console.error("stock-ai: extract failed", e);
  }

  await withTenant(actor.tenantId, async (tx) => {
    await tx.stockAiDocumentItem.deleteMany({ where: { documentId } });
    if (!result) {
      await tx.stockAiDocument.update({ where: { id: documentId }, data: { status: "FAILED", error: errorCode } });
      return;
    }
    const { doc } = result;
    await tx.stockAiDocumentItem.createMany({
      data: doc.items.map((item, i) => ({
        tenantId: actor.tenantId,
        documentId,
        lineNumber: i + 1,
        originalName: item.originalName,
        barcode: item.barcode?.slice(0, 64) ?? null,
        quantity: qty3(fits(parseNumber(item.quantity), 11)),
        unit: item.unit?.slice(0, 40) ?? null,
        unitPrice: money(fits(parseNumber(item.unitPrice), 12)),
        lineTotal: money(fits(parseNumber(item.lineTotal), 12)),
        warnings: checkItem(item),
      })),
    });
    await tx.stockAiDocument.update({
      where: { id: documentId },
      data: {
        status: "EXTRACTED",
        error: null,
        model: result.model,
        documentNumber: doc.documentNumber,
        documentDate: doc.documentDate,
        supplierName: doc.supplierName,
        totalAmount: money(fits(parseNumber(doc.totalAmount), 12)),
        warnings: checkDocument(doc),
      },
    });
    await recordAudit(tx, actor, { action: "stock_ai.extract", entity: "stock_ai_document", entityId: documentId, details: { items: doc.items.length, source: stored.source } });
  });
}

export async function uploadDocument(actor: CurrentUser, file: { name: string; bytes: Uint8Array }) {
  assertCan(actor, "stock.manage");
  if (!actor.storeId) throw new AppError("VALIDATION_ERROR", "User has no store");
  if (file.bytes.length === 0) throw new AppError("VALIDATION_ERROR", "The file is empty");
  if (file.bytes.length > MAX_FILE_BYTES) throw new AppError("VALIDATION_ERROR", "File is too large", { reason: "FILE_TOO_LARGE" });
  const kind = detectFileKind(file.name, file.bytes);
  if (!kind) throw new AppError("VALIDATION_ERROR", "Unsupported file type", { reason: "FILE_UNSUPPORTED" });

  const storeId = actor.storeId;
  const contentHash = createHash("sha256").update(file.bytes).digest("hex");
  let id: string;
  try {
    id = await withTenant(actor.tenantId, async (tx) => {
      const same = await tx.stockAiDocument.findUnique({ where: { tenantId_contentHash: { tenantId: actor.tenantId, contentHash } }, select: { id: true } });
      if (same) throw new AppError("CONFLICT", "Document already uploaded", { reason: "DUPLICATE", documentId: same.id });
      const d = await tx.stockAiDocument.create({
        data: {
          tenantId: actor.tenantId,
          storeId,
          createdBy: actor.id,
          fileName: file.name.slice(0, 200),
          mimeType: MIME[kind],
          fileSize: file.bytes.length,
          fileData: new Uint8Array(file.bytes),
          contentHash,
          source: kind.startsWith("TABLE") ? "TABLE" : "GEMINI",
        },
        select: { id: true },
      });
      await recordAudit(tx, actor, { action: "stock_ai.upload", entity: "stock_ai_document", entityId: d.id, details: { fileName: file.name.slice(0, 200), size: file.bytes.length } });
      return d.id;
    });
  } catch (e) {
    // Гонка двух одинаковых загрузок: уникальный индекс не даёт создать дубль.
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw new AppError("CONFLICT", "Document already uploaded", { reason: "DUPLICATE" });
    throw e;
  }
  await processDocument(actor, id);
  return getDocument(actor, id);
}

// Повтор разбора без новой загрузки: только для документа с ошибкой.
export async function retryDocument(actor: CurrentUser, id: string) {
  assertCan(actor, "stock.manage");
  const d = await withTenant(actor.tenantId, (tx) => tx.stockAiDocument.findUnique({ where: { id }, select: { status: true } }));
  if (!d) throw new AppError("NOT_FOUND", "Document not found");
  if (d.status !== "FAILED") throw new AppError("CONFLICT", "Only failed documents can be retried");
  await processDocument(actor, id);
  return getDocument(actor, id);
}

export async function listDocuments(actor: CurrentUser) {
  assertCan(actor, "stock.manage");
  const rows = await withTenant(actor.tenantId, (tx) =>
    tx.stockAiDocument.findMany({ orderBy: { createdAt: "desc" }, take: 50, select: { ...docSelect, _count: { select: { items: true } } } }),
  );
  return { items: rows.map((r) => ({ ...view(r), itemsCount: r._count.items })) };
}

export async function getDocument(actor: CurrentUser, id: string) {
  assertCan(actor, "stock.manage");
  const d = await withTenant(actor.tenantId, (tx) =>
    tx.stockAiDocument.findUnique({ where: { id }, select: { ...docSelect, items: { orderBy: { lineNumber: "asc" } } } }),
  );
  if (!d) throw new AppError("NOT_FOUND", "Document not found");
  return {
    ...view(d),
    items: d.items.map((i) => ({
      lineNumber: i.lineNumber,
      originalName: i.originalName,
      barcode: i.barcode,
      quantity: i.quantity?.toFixed(3) ?? null,
      unit: i.unit,
      unitPrice: i.unitPrice?.toFixed(2) ?? null,
      lineTotal: i.lineTotal?.toFixed(2) ?? null,
      warnings: i.warnings as string[],
    })),
  };
}
