import { requireUser } from "@/lib/auth-request";
import { handle, readJson } from "@/lib/errors";
import { quickCreateProduct } from "@/modules/catalog/quick-create";

// Быстрое заведение товара на кассе: { name, salePrice, barcode? } -> товар в формате каталога кассы.
export function POST(request: Request) {
  return handle(async () => {
    const user = await requireUser(request);
    return Response.json(await quickCreateProduct(user, await readJson(request)), { status: 201 });
  });
}
