import { requireUser } from "@/lib/auth-request";
import { handle, readJson } from "@/lib/errors";
import { adjustCoins } from "@/modules/loyalty/service";

// Ручная корректировка монет клиента (только владелец): { amount: целое со знаком, note: причина }.
export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const user = await requireUser(request);
    return Response.json(await adjustCoins(user, (await params).id, await readJson(request)));
  });
}
