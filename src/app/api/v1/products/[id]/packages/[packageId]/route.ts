import { requireUser } from "@/lib/auth-request";
import { handle, readJson } from "@/lib/errors";
import { deletePackage, updatePackage } from "@/modules/catalog/packages";

type Params = { params: Promise<{ id: string; packageId: string }> };

// Изменение и удаление упаковки товара (F1). Ответ — карточка товара целиком.
export function PATCH(request: Request, { params }: Params) {
  return handle(async () => {
    const user = await requireUser(request);
    const { id, packageId } = await params;
    return Response.json(await updatePackage(user, id, packageId, await readJson(request)));
  });
}

export function DELETE(request: Request, { params }: Params) {
  return handle(async () => {
    const user = await requireUser(request);
    const { id, packageId } = await params;
    return Response.json(await deletePackage(user, id, packageId));
  });
}
