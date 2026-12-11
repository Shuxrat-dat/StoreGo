import ExcelJS from "exceljs";
import { AppError } from "@/lib/errors";
import { parseCsv } from "./csv";
import { BARCODE_PATTERN, moneySchema, quantitySchema } from "./schema";

export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
export const MAX_IMPORT_ROWS = 5000;

export type ImportColumn = "name" | "price" | "unit" | "barcode" | "category" | "weighed" | "minStock";

// Допустимые заголовки колонок (без учёта регистра): английские, русские, узбекские.
const ALIASES: Record<ImportColumn, string[]> = {
  name: ["name", "название", "наименование", "nomi"],
  price: ["price", "цена", "narxi"],
  unit: ["unit", "единица", "ед.", "birlik"],
  barcode: ["barcode", "штрихкод", "штрих-код", "shtrixkod"],
  category: ["category", "категория", "kategoriya"],
  weighed: ["weighed", "весовой", "vazn"],
  // Минимальный остаток для списка «мало на складе» (0 — не контролировать).
  minStock: ["min_stock", "minstock", "min stock", "минимальный остаток", "мин. остаток", "мин остаток", "минимум", "minimal qoldiq", "min qoldiq"],
};

export type ImportRow = { row: number; cells: Partial<Record<ImportColumn, string>> };

export async function readXlsx(bytes: Uint8Array): Promise<string[][]> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(Buffer.from(bytes) as never);
  } catch {
    throw new AppError("VALIDATION_ERROR", "Cannot read the xlsx file");
  }
  const sheet = workbook.worksheets[0];
  if (!sheet) return [];
  if (sheet.rowCount > MAX_IMPORT_ROWS + 1) {
    throw new AppError("VALIDATION_ERROR", `Too many rows (max ${MAX_IMPORT_ROWS})`);
  }
  const table: string[][] = [];
  for (let r = 1; r <= sheet.rowCount; r++) {
    const row = sheet.getRow(r);
    const cells: string[] = [];
    for (let c = 1; c <= sheet.columnCount; c++) cells.push(row.getCell(c).text ?? "");
    table.push(cells);
  }
  return table;
}

// Файл -> строки с канонически названными колонками. Номер строки — как в файле (заголовок = 1).
// required — обязательные колонки; для товаров name и price, справочник без цен просит name и barcode.
export async function readRows(fileName: string, bytes: Uint8Array, required: readonly ImportColumn[] = ["name", "price"]): Promise<ImportRow[]> {
  const lower = fileName.toLowerCase();
  let table: string[][];
  if (lower.endsWith(".csv")) table = parseCsv(new TextDecoder("utf-8").decode(bytes));
  else if (lower.endsWith(".xlsx")) table = await readXlsx(bytes);
  else throw new AppError("VALIDATION_ERROR", "Unsupported file type (use .csv or .xlsx)");

  const isEmpty = (cells: string[]) => cells.every((c) => c.trim() === "");
  const headerIndex = table.findIndex((cells) => !isEmpty(cells));
  if (headerIndex < 0) throw new AppError("VALIDATION_ERROR", "The file is empty");

  const columns = new Map<number, ImportColumn>();
  table[headerIndex].forEach((header, i) => {
    const key = header.trim().toLowerCase();
    const column = (Object.keys(ALIASES) as ImportColumn[]).find((c) => ALIASES[c].includes(key));
    if (column && ![...columns.values()].includes(column)) columns.set(i, column);
  });
  for (const column of required) {
    if (![...columns.values()].includes(column)) {
      throw new AppError("VALIDATION_ERROR", `Missing required column: ${column}`);
    }
  }

  const rows: ImportRow[] = [];
  for (let i = headerIndex + 1; i < table.length; i++) {
    if (isEmpty(table[i])) continue;
    const cells: ImportRow["cells"] = {};
    columns.forEach((column, index) => {
      cells[column] = (table[i][index] ?? "").trim();
    });
    rows.push({ row: i + 1, cells });
  }
  if (rows.length > MAX_IMPORT_ROWS) {
    throw new AppError("VALIDATION_ERROR", `Too many rows (max ${MAX_IMPORT_ROWS})`);
  }
  return rows;
}

export type ParsedRow = {
  name: string;
  price: string;
  unit?: string;
  barcode?: string;
  category?: string;
  weighed?: boolean;
  // Не указан в файле — у существующего товара не меняется, у нового 0.
  minStock?: string;
};
export type RowResult = { ok: true; data: ParsedRow } | { ok: false; code: string; message: string };

const TRUE_VALUES = ["1", "true", "yes", "y", "+", "да", "ha"];
const FALSE_VALUES = ["0", "false", "no", "n", "-", "нет", "yoq"];

// Проверка одной строки без обращения к БД (единицу проверяет сервис).
export function parseRow(cells: ImportRow["cells"]): RowResult {
  const name = (cells.name ?? "").trim();
  if (!name || name.length > 200) {
    return { ok: false, code: "name_invalid", message: "Name is required (up to 200 characters)" };
  }
  const price = (cells.price ?? "").replace(/[\s\u00a0]/g, "").replace(",", ".");
  if (!moneySchema.safeParse(price).success) {
    return { ok: false, code: "price_invalid", message: "Invalid price" };
  }
  const barcode = cells.barcode || undefined;
  if (barcode && !BARCODE_PATTERN.test(barcode)) {
    return { ok: false, code: "barcode_invalid", message: "Invalid barcode" };
  }
  let weighed: boolean | undefined;
  const w = (cells.weighed ?? "").toLowerCase();
  if (w) {
    if (TRUE_VALUES.includes(w)) weighed = true;
    else if (FALSE_VALUES.includes(w)) weighed = false;
    else return { ok: false, code: "weighed_invalid", message: "Invalid value in the weighed column" };
  }
  // Минимальный остаток: неотрицательное число до 3 знаков, запятая допустима, пробелы между разрядами убираются.
  const minStockText = (cells.minStock ?? "").replace(/[\s\u00a0]/g, "").replace(",", ".");
  let minStock: string | undefined;
  if (minStockText) {
    if (!quantitySchema.safeParse(minStockText).success) {
      return { ok: false, code: "min_stock_invalid", message: "Invalid minimum stock" };
    }
    minStock = minStockText;
  }
  return {
    ok: true,
    data: {
      name,
      price,
      unit: cells.unit?.toLowerCase() || undefined,
      barcode,
      category: cells.category || undefined,
      weighed,
      minStock,
    },
  };
}
