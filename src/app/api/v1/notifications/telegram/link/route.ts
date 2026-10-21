import { requireUser } from "@/lib/auth-request";
import { handle } from "@/lib/errors";
import { createLinkCode, unlinkTelegram } from "@/modules/notifications/service";

// Ссылка на бота с одноразовым кодом (15 минут) для привязки своего Telegram.
export function POST(request: Request) {
  return handle(async () => Response.json(await createLinkCode(await requireUser(request)), { status: 201 }));
}

// Отвязать свой Telegram.
export function DELETE(request: Request) {
  return handle(async () => Response.json(await unlinkTelegram(await requireUser(request))));
}
