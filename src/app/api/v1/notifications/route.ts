import { requireUser } from "@/lib/auth-request";
import { handle } from "@/lib/errors";
import { getNotificationState } from "@/modules/notifications/service";

// Состояние уведомлений: настроен ли Telegram, мой статус, получатели (владелец и администратор).
export function GET(request: Request) {
  return handle(async () => Response.json(await getNotificationState(await requireUser(request))));
}
