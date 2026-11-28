import { requireUser } from "@/lib/auth-request";
import { handle } from "@/lib/errors";
import { getCustomerDebt } from "@/modules/customers/debt-service";

// История долга клиента для кабинета (насия, H1): остаток и последние 100 операций.
export function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const user = await requireUser(request);
    return Response.json(await getCustomerDebt(user, (await params).id));
  });
}
