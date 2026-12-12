import { requireUser } from "@/lib/auth-request";
import { AppError, handle, readJson } from "@/lib/errors";
import { applyWeighedCategories, applyWeighedPlu, getWeighedSetup } from "@/modules/catalog/weighed-setup";

// Подготовка весовых товаров (категории и PLU пачкой). Владелец и администратор (printer.manage + catalog.edit).
// GET -> данные для предпросмотра; POST { kind: "categories" | "plu", rows } -> запись ровно показанного списка.
export function GET(request: Request) {
  return handle(async () => Response.json(await getWeighedSetup(await requireUser(request))));
}

export function POST(request: Request) {
  return handle(async () => {
    const actor = await requireUser(request);
    const body = (await readJson(request)) as { kind?: string };
    if (body.kind === "categories") return Response.json(await applyWeighedCategories(actor, body));
    if (body.kind === "plu") return Response.json(await applyWeighedPlu(actor, body));
    throw new AppError("VALIDATION_ERROR", "Unknown kind");
  });
}
