import { requireUser } from "@/lib/auth-request";
import { handle, readJson } from "@/lib/errors";
import { setDebtPermission } from "@/modules/sales/refund-service";

// Разрешение кассиру продавать в долг (насия, H1, только владелец): { "allowed": true | false }.
export function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const user = await requireUser(request);
    return Response.json(await setDebtPermission(user, (await params).id, await readJson(request)));
  });
}
