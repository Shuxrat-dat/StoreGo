import { requireUser } from "@/lib/auth-request";
import { handle } from "@/lib/errors";
import { assertCan } from "@/lib/permissions";

// Шаблон CSV (UTF-8 с BOM, чтобы Excel открыл кириллицу).
const TEMPLATE = [
  "name;price;unit;barcode;category;weighed;min_stock",
  "Молоко 1л;12500;pcs;4780001112223;Молочные;0;20",
  "Яблоки;15000;kg;;Фрукты;1;10,5",
  "",
].join("\r\n");

export function GET(request: Request) {
  return handle(async () => {
    assertCan(await requireUser(request), "catalog.edit");
    return new Response("\ufeff" + TEMPLATE, {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": 'attachment; filename="products-template.csv"',
      },
    });
  });
}
