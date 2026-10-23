import { requireUser } from "@/lib/auth-request";
import { handle, readJson } from "@/lib/errors";
import { printTestPage } from "@/modules/printing/service";

// Тестовая печать: проверка принтера, кодировки кириллицы и ширины ленты. Только владелец и администратор.
export function POST(request: Request) {
  return handle(async () => Response.json(await printTestPage(await requireUser(request), await readJson(request))));
}
