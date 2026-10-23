import { requireUser } from "@/lib/auth-request";
import { handle } from "@/lib/errors";
import { openCashDrawer } from "@/modules/printing/service";

// Открыть денежный ящик (импульс через принтер). Только владелец и администратор.
export function POST(request: Request) {
  return handle(async () => Response.json(await openCashDrawer(await requireUser(request))));
}
