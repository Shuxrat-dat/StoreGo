import { requireUser } from "@/lib/auth-request";
import { handle } from "@/lib/errors";
import { listSupplierDebts } from "@/modules/purchasing/supplier-debt-service";

// Долг перед поставщиками (H4, владелец и администратор): кому и сколько, что к оплате по сроку и что просрочено.
export function GET(request: Request) {
  return handle(async () => {
    const user = await requireUser(request);
    return Response.json(await listSupplierDebts(user));
  });
}
