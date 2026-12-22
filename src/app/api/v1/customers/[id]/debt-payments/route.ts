import { requireUser } from "@/lib/auth-request";
import { handle, readJson } from "@/lib/errors";
import { payDebt } from "@/modules/customers/debt-service";

// Погашение долга клиента на кассе (насия, H1): { clientUuid, shiftId, method: CASH | CARD, amount }.
// 201 — принято; 200 — повтор с тем же clientUuid, возвращается уже принятое погашение.
export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const user = await requireUser(request);
    const { payment, created } = await payDebt(user, (await params).id, await readJson(request));
    return Response.json(payment, { status: created ? 201 : 200 });
  });
}
