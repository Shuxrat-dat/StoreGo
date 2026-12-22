import { requireUser } from "@/lib/auth-request";
import { handle } from "@/lib/errors";
import { listOutbox } from "@/modules/notifications/service";

// История отправок магазина (владелец и администратор): статусы и ошибки, без текста отчётов.
export function GET(request: Request) {
  return handle(async () => Response.json(await listOutbox(await requireUser(request))));
}
