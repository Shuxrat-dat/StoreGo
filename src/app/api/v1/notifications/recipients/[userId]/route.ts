import { requireUser } from "@/lib/auth-request";
import { handle, readJson } from "@/lib/errors";
import { updateRecipient } from "@/modules/notifications/service";

// Разрешение на уведомления (только владелец) или язык своих сообщений.
export function PATCH(request: Request, { params }: { params: Promise<{ userId: string }> }) {
  return handle(async () => {
    const user = await requireUser(request);
    return Response.json(await updateRecipient(user, (await params).userId, await readJson(request)));
  });
}
