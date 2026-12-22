import { requireUser } from "@/lib/auth-request";
import { handle, readJson } from "@/lib/errors";
import { deleteProduct, updateProduct } from "@/modules/catalog/service";

export function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const user = await requireUser(request);
    return Response.json(await updateProduct(user, (await params).id, await readJson(request)));
  });
}

// Удаление товара (G2): без истории — полностью, с историей — в архив. Ответ: { productId, result: "deleted" | "archived" }.
export function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const user = await requireUser(request);
    return Response.json(await deleteProduct(user, (await params).id));
  });
}
