import { requireUser } from "@/lib/auth-request";
import { handle, readJson } from "@/lib/errors";
import { setRefundPermission } from "@/modules/sales/refund-service";

// Разрешение кассиру оформлять возвраты (только владелец): { "allowed": true | false }.
export function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const user = await requireUser(request);
    return Response.json(await setRefundPermission(user, (await params).id, await readJson(request)));
  });
}
