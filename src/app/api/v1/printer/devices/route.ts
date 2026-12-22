import { requireUser } from "@/lib/auth-request";
import { handle } from "@/lib/errors";
import { listInstalledPrinters } from "@/modules/printing/settings";

// Принтеры, установленные в Windows на компьютере, где работает программа: { supported, items, error? }. Владелец и администратор.
export function GET(request: Request) {
  return handle(async () => Response.json(await listInstalledPrinters(await requireUser(request))));
}
