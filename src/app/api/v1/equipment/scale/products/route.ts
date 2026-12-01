import { requireUser } from "@/lib/auth-request";
import { handle } from "@/lib/errors";
import { getScaleExport, scaleExportCsv } from "@/modules/equipment/scale-export";

// Весовые товары для загрузки в весы (E5a): CSV «PLU;Name;Price». Только владелец и администратор (printer.manage).
export function GET(request: Request) {
  return handle(async () => {
    const { items } = await getScaleExport(await requireUser(request));
    return new Response(scaleExportCsv(items), {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": 'attachment; filename="scale-products.csv"',
        "cache-control": "no-store",
      },
    });
  });
}
