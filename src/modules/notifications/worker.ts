import { dispatchDue, type DispatchSummary } from "./dispatch";
import { enqueueDailyReportForShift } from "./enqueue";
import { pollUpdates } from "./link";
import { unreportedShifts } from "./queries";
import type { TelegramClient } from "./telegram";

export type CycleSummary = DispatchSummary & { swept: number; updates: number };

// Один цикл рабочего процесса: страховочная постановка пропущенных отчётов, отправка, опрос Telegram.
export async function runCycle(client: TelegramClient): Promise<CycleSummary> {
  let swept = 0;
  for (const s of await unreportedShifts(50)) {
    try {
      if ((await enqueueDailyReportForShift(s.tenant_id, s.shift_id)).created) swept++;
    } catch (e) {
      console.error("[notifications] sweep failed:", e instanceof Error ? e.message.slice(0, 200) : "error");
    }
  }
  const dispatched = await dispatchDue(client);
  let updates = 0;
  try {
    updates = await pollUpdates(client);
  } catch (e) {
    console.error("[notifications] poll failed:", e instanceof Error ? e.message.slice(0, 200) : "error");
  }
  return { ...dispatched, swept, updates };
}
