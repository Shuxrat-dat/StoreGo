import { requireUser } from "@/lib/auth-request";
import { handle } from "@/lib/errors";
import { getSupplierDebt } from "@/modules/purchasing/supplier-debt-service";

// Долг одному поставщику (H4): неоплаченные приходы и история оплат.
export function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const user = await requireUser(request);
    return Response.json(await getSupplierDebt(user, (await params).id));
  });
}
