import { requireUser } from "@/lib/auth-request";
import { handle } from "@/lib/errors";
import { retryOutbox } from "@/modules/notifications/service";

// Повторить отправку после ошибки (только сообщения со статусом FAILED).
export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => Response.json(await retryOutbox(await requireUser(request), (await params).id)));
}
