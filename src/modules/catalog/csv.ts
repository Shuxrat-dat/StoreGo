// Выгрузка справочника в CSV (колонки barcode, name, category, unit), которую принимает загрузка из файла. UTF-8 с BOM для Excel.
const csvCell = (v: string) => (/[",;\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
export function catalogToCsv(items: { barcode: string; name: string; category: string; unitCode: string }[]): string {
  const lines = items.map((i) => [i.barcode, i.name, i.category, i.unitCode].map(csvCell).join(","));
  return `\uFEFF${["barcode,name,category,unit", ...lines].join("\r\n")}\r\n`;
}

// Разбор CSV (RFC 4180): кавычки, "" внутри кавычек, переводы строк в ячейках.
// Разделитель определяется по первой строке: ; или табуляция или запятая.
export function parseCsv(input: string): string[][] {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  const delimiter = [";", "\t", ","].reduce(
    (best, d) => (firstLine.split(d).length > firstLine.split(best).length ? d : best),
    ";",
  );

  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === delimiter) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }
  if (cell !== "" || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}
