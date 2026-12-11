import { z } from "zod";

// AI-приёмка (AI1): ограничения загрузки и форма разобранной накладной.
export const MAX_FILE_BYTES = 8 * 1024 * 1024;
export const MAX_ITEMS = 500;

export type FileKind = "TABLE_XLSX" | "TABLE_CSV" | "PDF" | "JPEG" | "PNG";

const startsWith = (b: Uint8Array, sig: number[]) => sig.every((v, i) => b[i] === v);

// Тип определяется по содержимому, а не по расширению или заявленному MIME. null — формат не поддерживается.
export function detectFileKind(name: string, bytes: Uint8Array): FileKind | null {
  const lower = name.toLowerCase();
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46]) && lower.endsWith(".pdf")) return "PDF";
  if (startsWith(bytes, [0xff, 0xd8, 0xff]) && /\.jpe?g$/.test(lower)) return "JPEG";
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47]) && lower.endsWith(".png")) return "PNG";
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04]) && lower.endsWith(".xlsx")) return "TABLE_XLSX";
  // CSV — текст: без нулевых байтов в начале файла.
  if (lower.endsWith(".csv") && !bytes.subarray(0, 4096).includes(0)) return "TABLE_CSV";
  return null;
}

export const MIME: Record<FileKind, string> = {
  TABLE_XLSX: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  TABLE_CSV: "text/csv",
  PDF: "application/pdf",
  JPEG: "image/jpeg",
  PNG: "image/png",
};

// Строка накладной: числа — строкой (без float), неизвестное — null.
export type ParsedItem = {
  originalName: string;
  barcode: string | null;
  quantity: string | null;
  unit: string | null;
  unitPrice: string | null;
  lineTotal: string | null;
};

export type ParsedDocument = {
  documentNumber: string | null;
  documentDate: string | null;
  supplierName: string | null;
  totalAmount: string | null;
  items: ParsedItem[];
};

const nullableText = z.string().trim().max(300).nullable().optional().transform((v) => (v ? v : null));

// Ответ Gemini проверяется строго: всё, чего нет в документе, должно прийти как null.
export const geminiDocumentSchema = z.object({
  documentNumber: nullableText,
  documentDate: nullableText,
  supplierName: nullableText,
  totalAmount: nullableText,
  items: z
    .array(
      z.object({
        originalName: z.string().trim().min(1).max(300),
        barcode: nullableText,
        quantity: nullableText,
        unit: nullableText,
        unitPrice: nullableText,
        lineTotal: nullableText,
      }),
    )
    .max(MAX_ITEMS),
});
