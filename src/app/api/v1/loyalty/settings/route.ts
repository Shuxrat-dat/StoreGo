import { requireUser } from "@/lib/auth-request";
import { handle, readJson } from "@/lib/errors";
import { getLoyaltySettings, updateLoyaltySettings } from "@/modules/loyalty/service";

// Настройки монет магазина. GET — все, кто работает с клиентами (кассиру нужен лимит списания); PUT — только владелец.
export function GET(request: Request) {
  return handle(async () => Response.json(await getLoyaltySettings(await requireUser(request))));
}

export function PUT(request: Request) {
  return handle(async () => {
    const user = await requireUser(request);
    return Response.json(await updateLoyaltySettings(user, await readJson(request)));
  });
}
