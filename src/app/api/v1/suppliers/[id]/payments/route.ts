import { requireUser } from "@/lib/auth-request";
import { handle, readJson } from "@/lib/errors";
import { paySupplier } from "@/modules/purchasing/supplier-debt-service";

// Оплата поставщику (H4): { clientUuid, amount, source: CASH_REGISTER | OUTSIDE, shiftId? (для кассы), note? }.
// 201 — принято; 200 — повтор с тем же clientUuid.
export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const user = await requireUser(request);
    const { payment, created } = await paySupplier(user, (await params).id, await readJson(request));
    return Response.json(payment, { status: created ? 201 : 200 });
  });
}
