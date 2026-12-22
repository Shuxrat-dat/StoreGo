import { createHash, timingSafeEqual } from "node:crypto";
import { AppError, handle } from "@/lib/errors";
import { getTelegramClient } from "@/modules/notifications/telegram";
import { runCycle } from "@/modules/notifications/worker";

const sha256 = (value: string) => createHash("sha256").update(value).digest();

// Один цикл отправки по запросу внешнего планировщика (Windows Task Scheduler, cron). Основной способ —
// постоянный процесс `npm run notify:worker`. Ключ NOTIFY_CRON_KEY (не короче 16 символов) задаётся в .env сервера.
export function POST(request: Request) {
  return handle(async () => {
    const key = process.env.NOTIFY_CRON_KEY ?? "";
    if (key.length < 16) throw new AppError("INTERNAL", "Dispatch endpoint is not configured");
    if (!timingSafeEqual(sha256(request.headers.get("x-notify-key") ?? ""), sha256(key))) {
      throw new AppError("UNAUTHENTICATED", "Invalid key");
    }
    const client = getTelegramClient();
    if (!client) throw new AppError("INTERNAL", "Telegram is not configured");
    return Response.json(await runCycle(client));
  });
}
