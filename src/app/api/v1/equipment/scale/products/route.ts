import { requireUser } from "@/lib/auth-request";
import { handle } from "@/lib/errors";
import { getScaleExport, scaleExportCsv, scaleExportYesPos } from "@/modules/equipment/scale-export";

// Весовые товары для загрузки в весы (E5a): CSV «PLU;Name;Price». Только владелец и администратор (printer.manage).
export function GET(request: Request) {
  return handle(async () => {
    const { items } = await getScaleExport(await requireUser(request));
    const yespos = new URL(request.url).searchParams.get("format") === "yespos";
    return new Response(yespos ? scaleExportYesPos(items) : scaleExportCsv(items), {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="${yespos ? "scale.txt" : "scale-products.csv"}"`,
        "cache-control": "no-store",
      },
    });
  });
}
