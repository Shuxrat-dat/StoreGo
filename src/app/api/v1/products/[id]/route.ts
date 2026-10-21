import { requireUser } from "@/lib/auth-request";
import { handle, readJson } from "@/lib/errors";
import { updateProduct } from "@/modules/catalog/service";

export function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const user = await requireUser(request);
    return Response.json(await updateProduct(user, (await params).id, await readJson(request)));
  });
}
