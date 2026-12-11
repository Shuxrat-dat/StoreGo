import { ExtractError } from "./gemini";
import { parseCsv } from "@/modules/catalog/csv";
import { readXlsx } from "@/modules/catalog/import-parse";
import { MAX_ITEMS, type ParsedDocument } from "./schema";

type Column = "name" | "barcode" | "quantity" | "unit" | "unitPrice" | "lineTotal";

// Заголовки колонок накладной без учёта регистра: русские, узбекские (латиница), английские.
const ALIASES: Record<Column, string[]> = {
  name: ["name", "название", "наименование", "товар", "наименование товара", "nomi", "mahsulot", "tovar"],
  barcode: ["barcode", "штрихкод", "штрих-код", "shtrixkod"],
  quantity: ["qty", "quantity", "количество", "кол-во", "кол.", "miqdor", "soni"],
  unit: ["unit", "ед.", "ед. изм.", "единица", "ед.изм.", "birlik"],
  unitPrice: ["price", "цена", "цена закупки", "цена за ед.", "narxi", "narx"],
  lineTotal: ["total", "сумма", "итого", "стоимость", "summa", "jami"],
};

const isEmpty = (cells: string[]) => cells.every((c) => c.trim() === "");

// Excel/CSV без AI: заголовок — первая строка, где найдены колонки названия и (количества или цены).
// shortcut: только первый лист и поиск колонок по названиям; ручное сопоставление колонок — в следующих шагах.
export async function parseTable(kind: "TABLE_XLSX" | "TABLE_CSV", bytes: Uint8Array): Promise<ParsedDocument> {
  const table = kind === "TABLE_CSV" ? parseCsv(new TextDecoder("utf-8").decode(bytes)) : await readXlsx(bytes);

  let headerIndex = -1;
  let columns = new Map<number, Column>();
  for (let r = 0; r < Math.min(table.length, 30) && headerIndex < 0; r++) {
    const found = new Map<number, Column>();
    table[r].forEach((header, i) => {
      const key = header.trim().toLowerCase();
      const column = (Object.keys(ALIASES) as Column[]).find((c) => ALIASES[c].includes(key));
      if (column && ![...found.values()].includes(column)) found.set(i, column);
    });
    const has = (c: Column) => [...found.values()].includes(c);
    if (has("name") && (has("quantity") || has("unitPrice"))) {
      headerIndex = r;
      columns = found;
    }
  }
  if (headerIndex < 0) throw new ExtractError("NO_COLUMNS");

  const items: ParsedDocument["items"] = [];
  for (let i = headerIndex + 1; i < table.length; i++) {
    if (isEmpty(table[i])) continue;
    const cell = (c: Column) => {
      const index = [...columns.entries()].find(([, col]) => col === c)?.[0];
      return index === undefined ? null : (table[i][index] ?? "").trim() || null;
    };
    const originalName = cell("name");
    if (!originalName) continue; // строка итогов и подобное без названия
    items.push({
      originalName: originalName.slice(0, 300),
      barcode: cell("barcode"),
      quantity: cell("quantity"),
      unit: cell("unit"),
      unitPrice: cell("unitPrice"),
      lineTotal: cell("lineTotal"),
    });
  }
  if (items.length > MAX_ITEMS) throw new ExtractError("TOO_MANY_ITEMS");
  return { documentNumber: null, documentDate: null, supplierName: null, totalAmount: null, items };
}
