import { requireUser } from "@/lib/auth-request";
import { handle } from "@/lib/errors";
import { postStocktake } from "@/modules/inventory/stocktake-service";

// Провести ревизию (H2, владелец и администратор): остатки меняются на разницу, итог — в журнал и в Telegram.
export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const user = await requireUser(request);
    return Response.json(await postStocktake(user, (await params).id));
  });
}
