import { requireUser } from "@/lib/auth-request";
import { handle } from "@/lib/errors";
import { listDebtors } from "@/modules/customers/debt-service";

// Должники магазина (насия, H1): ?page=&limit= ; крупный долг сверху, totalDebt — общий долг всех клиентов.
export function GET(request: Request) {
  return handle(async () => {
    const user = await requireUser(request);
    return Response.json(await listDebtors(user, Object.fromEntries(new URL(request.url).searchParams)));
  });
}
