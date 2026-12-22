import { dispatchDue, type DispatchSummary } from "./dispatch";
import { enqueueDailyReportForShift } from "./enqueue";
import { pollUpdates } from "./link";
import { unreportedShifts } from "./queries";
import { runScheduledReports } from "./schedule";
import type { TelegramClient } from "./telegram";

export type CycleSummary = DispatchSummary & { swept: number; updates: number; scheduled: number };

// Планировщик смотрит получателей не чаще раза в полминуты: время задаётся с точностью до минуты, а выборка идёт по всем магазинам.
export const SCHEDULE_SCAN_MS = 30_000;
let lastScanAt = 0;
export function resetScheduleThrottle() {
  lastScanAt = 0;
}

// Один цикл рабочего процесса: страховочная постановка пропущенных отчётов, отправка, опрос Telegram.
// now передаётся только в тестах: тогда проход планировщика идёт без паузы.
export async function runCycle(client: TelegramClient, opts: { now?: Date } = {}): Promise<CycleSummary> {
  let swept = 0;
  for (const s of await unreportedShifts(50)) {
    try {
      if ((await enqueueDailyReportForShift(s.tenant_id, s.shift_id)).created) swept++;
    } catch (e) {
      console.error("[notifications] sweep failed:", e instanceof Error ? e.message.slice(0, 200) : "error");
    }
  }
  let scheduled = 0;
  const at = opts.now ?? new Date();
  if (opts.now !== undefined || at.getTime() - lastScanAt >= SCHEDULE_SCAN_MS) {
    lastScanAt = at.getTime();
    try {
      scheduled = (await runScheduledReports(at)).queued;
    } catch (e) {
      console.error("[notifications] schedule failed:", e instanceof Error ? e.message.slice(0, 200) : "error");
    }
  }
  const dispatched = await dispatchDue(client);
  let updates = 0;
  try {
    updates = await pollUpdates(client);
  } catch (e) {
    console.error("[notifications] poll failed:", e instanceof Error ? e.message.slice(0, 200) : "error");
  }
  return { ...dispatched, swept, updates, scheduled };
}
