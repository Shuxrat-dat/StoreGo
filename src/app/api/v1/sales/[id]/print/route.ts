import { requireUser } from "@/lib/auth-request";
import { handle, readJson } from "@/lib/errors";
import { printSale } from "@/modules/printing/service";

// Печать чека на термопринтер напрямую (ESC/POS). Выключено, пока в .env не задан PRINTER_MODE: тогда ответ 409 PRINTER_OFF,
// и касса печатает через браузер.
export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const user = await requireUser(request);
    return Response.json(await printSale(user, (await params).id, await readJson(request)));
  });
}
