import { requireUser } from "@/lib/auth-request";
import { handle } from "@/lib/errors";
import { getStocktake } from "@/modules/inventory/stocktake-service";

// Ревизия со строками: учёт на момент подсчёта, посчитано, разница (H2).
export function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const user = await requireUser(request);
    return Response.json(await getStocktake(user, (await params).id));
  });
}
