import { requireUser } from "@/lib/auth-request";
import { handle } from "@/lib/errors";
import { listRefundCashiers } from "@/modules/sales/refund-service";

// Кассиры магазина и их разрешение на возвраты (только владелец).
export function GET(request: Request) {
  return handle(async () => {
    const user = await requireUser(request);
    return Response.json(await listRefundCashiers(user));
  });
}
