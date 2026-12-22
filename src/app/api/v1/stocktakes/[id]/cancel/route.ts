import { requireUser } from "@/lib/auth-request";
import { handle } from "@/lib/errors";
import { cancelStocktake } from "@/modules/inventory/stocktake-service";

// Отменить черновик ревизии (H2, владелец и администратор): остатки не меняются.
export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const user = await requireUser(request);
    return Response.json(await cancelStocktake(user, (await params).id));
  });
}
