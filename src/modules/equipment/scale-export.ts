import { assertCan } from "@/lib/permissions";
import { withTenant } from "@/lib/tenant-context";
import type { CurrentUser } from "@/modules/auth/service";
import { BOM, cleanName, priceCell, yesPosLine, type ScaleItem } from "./scale-file";

// Выгрузка весовых товаров для весов (E5a, ответ владельца 01.12.2026: «начинай с файла»). Весы YesPOS «Shtrix Tarozi»
// (Wi‑Fi) — протокол неизвестен, поэтому файл загружается в весы программой производителя. Колонки — предварительные:
// подстроить под программу весов, когда владелец её покажет (Q76).

// Чистая часть (файл со всеми настройками и отчётом) живёт в scale-file.ts, чтобы её можно было подключить без базы.
export { buildYesPosFile } from "./scale-file";
export type { ScaleItem, ScaleFile, ScaleFileOptions, ScaleSkip, ScaleWarning } from "./scale-file";

export type ScaleExport = { items: ScaleItem[]; withoutPlu: string[] };

// Активные весовые товары организации: с PLU — в файл, без PLU — список для владельца (их весы не узнают).
export async function getScaleExport(actor: CurrentUser): Promise<ScaleExport> {
  assertCan(actor, "printer.manage");
  return loadScaleExport(actor.tenantId);
}

// Права проверяет вызывающий: пользователь (getScaleExport) или токен выгрузки (scale-sync-token.ts).
export async function loadScaleExport(tenantId: string): Promise<ScaleExport> {
  const rows = await withTenant(tenantId, (tx) =>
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

// Файл scale.txt для программы YesPOS «AutoDownloadWithCsvFile» (по образцу из архива владельца 19.01.2026): без заголовка,
// UTF-8 с BOM, «;», CRLF. Колонки: PLU;название;;цена ;0;0;0;PLU;0;0;;01.01.01;0;7;11;0;01.01.2001. Смысл колонок после цены
// неизвестен — повторены как в образце. shortcut: кавычек в формате нет, «;» и переводы строк в названии заменяются пробелом.
export function scaleExportYesPos(items: ScaleItem[]): string {
  const lines = items.map((i) => yesPosLine(i.plu, cleanName(i.name), i.price));
  return BOM + lines.join("\r\n") + (lines.length ? "\r\n" : "");
}

// CSV для Excel: UTF-8 с BOM (кириллица), разделитель «;», строки CRLF — как шаблон импорта товаров.
export function scaleExportCsv(items: ScaleItem[]): string {
  const lines = ["PLU;Name;Price", ...items.map((i) => [i.plu, cell(i.name), priceCell(i.price)].join(";"))];
  return BOM + lines.join("\r\n") + "\r\n";
}
