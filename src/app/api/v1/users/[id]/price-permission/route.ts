import { requireUser } from "@/lib/auth-request";
import { handle, readJson } from "@/lib/errors";
import { setPriceOverridePermission } from "@/modules/sales/refund-service";

// Разрешение кассиру менять цену в чеке (G3, только владелец): { "allowed": true | false }.
export function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const user = await requireUser(request);
    return Response.json(await setPriceOverridePermission(user, (await params).id, await readJson(request)));
  });
}
