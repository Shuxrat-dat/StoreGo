import { assertCan } from "@/lib/permissions";
import { withTenant } from "@/lib/tenant-context";
import type { CurrentUser } from "@/modules/auth/service";

// Выгрузка весовых товаров для весов (E5a, ответ владельца 01.12.2026: «начинай с файла»). Весы YesPOS «Shtrix Tarozi»
// (Wi‑Fi) — протокол неизвестен, поэтому файл загружается в весы программой производителя. Колонки — предварительные:
// подстроить под программу весов, когда владелец её покажет (Q76).

export type ScaleItem = { plu: string; name: string; price: string };
export type ScaleExport = { items: ScaleItem[]; withoutPlu: string[] };

// Активные весовые товары организации: с PLU — в файл, без PLU — список для владельца (их весы не узнают).
export async function getScaleExport(actor: CurrentUser): Promise<ScaleExport> {
  assertCan(actor, "printer.manage");
  const rows = await withTenant(actor.tenantId, (tx) =>
    tx.product.findMany({
      where: { isWeighed: true, isActive: true, archivedAt: null },
      select: { name: true, plu: true, salePrice: true },
      orderBy: { name: "asc" },
    }),
  );
  const items = rows
    .filter((r) => r.plu)
    .map((r) => ({ plu: r.plu!, name: r.name, price: r.salePrice.toFixed(2) }))
    .sort((a, b) => Number(a.plu) - Number(b.plu) || a.plu.localeCompare(b.plu));
  return { items, withoutPlu: rows.filter((r) => !r.plu).map((r) => r.name) };
}

// Ячейка CSV: формулы Excel (=, +, -, @ в начале) обезвреживаются апострофом, ; " и перевод строки — в кавычках.
function cell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[;"\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

// Цена за кг без копеек, если они нулевые (сум): 9500.00 -> 9500, 9500.50 -> 9500.50.
function priceCell(price: string): string {
  return price.endsWith(".00") ? price.slice(0, -3) : price;
}

const BOM = String.fromCharCode(0xfeff);

// Файл scale.txt для программы YesPOS «AutoDownloadWithCsvFile» (по образцу из архива владельца 19.01.2026): без заголовка,
// UTF-8 с BOM, «;», CRLF. Колонки: PLU;название;;цена ;0;0;0;PLU;0;0;;01.01.01;0;7;11;0;01.01.2001. Смысл колонок после цены
// неизвестен — повторены как в образце. shortcut: кавычек в формате нет, «;» и переводы строк в названии заменяются пробелом.
export function scaleExportYesPos(items: ScaleItem[]): string {
  const lines = items.map((i) =>
    [i.plu, i.name.replace(/[;\r\n\s]+/g, " ").trim(), "", `${priceCell(i.price)} `, "0", "0", "0", i.plu, "0", "0", "", "01.01.01", "0", "7", "11", "0", "01.01.2001"].join(";"),
  );
  return BOM + lines.join("\r\n") + (lines.length ? "\r\n" : "");
}

// CSV для Excel: UTF-8 с BOM (кириллица), разделитель «;», строки CRLF — как шаблон импорта товаров.
export function scaleExportCsv(items: ScaleItem[]): string {
  const lines = ["PLU;Name;Price", ...items.map((i) => [i.plu, cell(i.name), priceCell(i.price)].join(";"))];
  return BOM +lines.join("\r\n") + "\r\n";
}
