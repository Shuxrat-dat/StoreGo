import { requireUser } from "@/lib/auth-request";
import { handle, readJson } from "@/lib/errors";
import { countStocktakeItem } from "@/modules/inventory/stocktake-service";

// Подсчёт товара в черновике ревизии (H2): { productId, countedQty }; повторный подсчёт заменяет прежний.
export function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const user = await requireUser(request);
    return Response.json(await countStocktakeItem(user, (await params).id, await readJson(request)));
  });
}
