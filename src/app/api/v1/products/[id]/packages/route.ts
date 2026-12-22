import { requireUser } from "@/lib/auth-request";
import { handle, readJson } from "@/lib/errors";
import { createPackage } from "@/modules/catalog/packages";

// Новая упаковка товара (F1). Ответ — карточка товара целиком.
export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const user = await requireUser(request);
    return Response.json(await createPackage(user, (await params).id, await readJson(request)), { status: 201 });
  });
}
