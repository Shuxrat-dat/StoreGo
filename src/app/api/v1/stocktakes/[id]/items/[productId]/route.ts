import { requireUser } from "@/lib/auth-request";
import { handle } from "@/lib/errors";
import { removeStocktakeItem } from "@/modules/inventory/stocktake-service";

// Убрать строку из черновика ревизии (H2).
export function DELETE(request: Request, { params }: { params: Promise<{ id: string; productId: string }> }) {
  return handle(async () => {
    const user = await requireUser(request);
    const { id, productId } = await params;
    return Response.json(await removeStocktakeItem(user, id, productId));
  });
}
