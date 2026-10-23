import { requireUser } from "@/lib/auth-request";
import { handle } from "@/lib/errors";
import { getPrinterStatus } from "@/modules/printing/service";

// Состояние принтера чеков: режим, цель, кодировка, ящик, проблема в настройках. Только владелец и администратор.
export function GET(request: Request) {
  return handle(async () => Response.json(getPrinterStatus(await requireUser(request))));
}
