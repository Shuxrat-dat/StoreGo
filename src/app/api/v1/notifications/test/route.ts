import { requireUser } from "@/lib/auth-request";
import { handle } from "@/lib/errors";
import { sendTestMessage } from "@/modules/notifications/service";
import { getTelegramClient } from "@/modules/notifications/telegram";

// Тестовое сообщение в свой Telegram.
export function POST(request: Request) {
  return handle(async () => Response.json(await sendTestMessage(await requireUser(request), getTelegramClient())));
}
