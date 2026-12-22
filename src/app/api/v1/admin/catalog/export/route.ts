import { readAdminToken } from "@/lib/admin-session-cookie";
import { handle } from "@/lib/errors";
import { exportCatalogCsv } from "@/modules/platform/catalog";

// Выгрузка общего справочника в CSV (колонки barcode, name, category, unit), которую принимает загрузка из файла. Только администратор продукта.
export function GET(request: Request) {
  return handle(async () => {
    const csv = await exportCatalogCsv(readAdminToken(request));
    return new Response(csv, {
      headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="catalog.csv"', "cache-control": "no-store" },
    });
  });
}
