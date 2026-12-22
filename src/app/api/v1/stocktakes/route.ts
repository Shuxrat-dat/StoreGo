import { requireUser } from "@/lib/auth-request";
import { handle, readJson } from "@/lib/errors";
import { createStocktake, listStocktakes } from "@/modules/inventory/stocktake-service";

// Ревизии магазина (H2): список последних 50 и создание новой { categoryId? } (весь магазин или категория).
export function GET(request: Request) {
  return handle(async () => {
    const user = await requireUser(request);
    return Response.json(await listStocktakes(user));
  });
}

export function POST(request: Request) {
  return handle(async () => {
    const user = await requireUser(request);
    return Response.json(await createStocktake(user, await readJson(request)), { status: 201 });
  });
}
