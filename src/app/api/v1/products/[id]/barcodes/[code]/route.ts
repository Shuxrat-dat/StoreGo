import { requireUser } from "@/lib/auth-request";
import { handle } from "@/lib/errors";
import { removeBarcode } from "@/modules/catalog/service";

// Удаление штрихкода товара (G1).
export function DELETE(request: Request, { params }: { params: Promise<{ id: string; code: string }> }) {
  return handle(async () => {
    const user = await requireUser(request);
    const { id, code } = await params;
    return Response.json(await removeBarcode(user, id, decodeURIComponent(code)));
  });
}
