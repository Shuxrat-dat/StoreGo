import { requireUser } from "@/lib/auth-request";
import { handle } from "@/lib/errors";
import { restoreProduct } from "@/modules/catalog/service";

// Возврат товара из архива (G2). Ответ — карточка товара.
export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const user = await requireUser(request);
    return Response.json(await restoreProduct(user, (await params).id));
  });
}
