import type { Prisma } from "@/generated/prisma/client";
import { withTenant } from "@/lib/tenant-context";
import { scheduleCandidates, type ScheduleCandidate } from "./queries";
import { WINDOW_DAYS } from "@/modules/inventory/forecast";
import { buildBuySnapshot, buildMorningSnapshot } from "./morning";
import { buildSnapshot } from "./report";
import { sanitizeError } from "./telegram";

// Отчёты по расписанию: ежедневные и недельные, в заданное получателем время (Asia/Tashkent, UTC+5 без перехода на летнее).
// Решение «пора ли» — чистая функция dueSlot (время подставляется, поэтому проверяется тестами);
// постановка в очередь идемпотентна: снимок уникален по магазину, дню, виду и времени (частичный индекс БД),
// сообщение — по снимку и получателю.

const TZ = "Asia/Tashkent";
// Время отправки с 12:00 и позже — отчёт за сегодня; раньше — за вчерашний день (итоги, а не «пока ничего нет»).
export const TODAY_FROM_MINUTES = 12 * 60;
export const WEEK_DAYS = 7;

export type SlotKind = "DAILY" | "WEEKLY" | "MORNING" | "MORNING_BUY";

// Утренняя сводка уходит в 09:00 по Ташкенту, как и вечерние отчёты, — в течение календарного дня после этого времени.
export const MORNING_MINUTES = 9 * 60;
export type Slot = { kind: SlotKind; reportDay: string; periodStart: string; slotMinutes: number };

const WEEKDAYS: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };

// Дата, минуты от полуночи и день недели (1 — понедельник … 7 — воскресенье) по Ташкенту.
export function tashkentClock(now: Date): { date: string; minutes: number; weekday: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    weekday: "short",
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    minutes: Number(get("hour")) * 60 + Number(get("minute")),
    weekday: WEEKDAYS[get("weekday")] ?? 0,
  };
}

// YYYY-MM-DD ± дни (календарная арифметика без часовых поясов).
export function addDays(isoDate: string, delta: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
}

// Пора ли отправлять получателю с такими настройками. Отправка возможна в течение всего календарного дня (Ташкент) после
// заданного времени: если рабочий процесс был выключен в момент отправки, отчёт придёт позже в тот же день, на следующий не переносится.
export function dueSlot(now: Date, s: { mode: string; minutes: number; weeklyDay: number }): Slot | null {
  if (s.mode !== "DAILY" && s.mode !== "WEEKLY") return null;
  const clock = tashkentClock(now);
  if (clock.minutes < s.minutes) return null;
  if (s.mode === "WEEKLY" && clock.weekday !== s.weeklyDay) return null;
  const reportDay = s.minutes >= TODAY_FROM_MINUTES ? clock.date : addDays(clock.date, -1);
  return {
    kind: s.mode,
    reportDay,
    periodStart: s.mode === "WEEKLY" ? addDays(reportDay, -(WEEK_DAYS - 1)) : reportDay,
    slotMinutes: s.minutes,
  };
}

// Пора ли присылать утреннюю сводку (MORNING) или закупку (MORNING_BUY): после 09:00 по Ташкенту, за вчерашний день.
export function dueMorning(now: Date, kind: "MORNING" | "MORNING_BUY" = "MORNING"): Slot | null {
  const clock = tashkentClock(now);
  if (clock.minutes < MORNING_MINUTES) return null;
  const reportDay = addDays(clock.date, -1);
  return { kind, reportDay, periodStart: reportDay, slotMinutes: MORNING_MINUTES };
}

// Какие утренние сообщения получает роль: владелец и администратор — сводку и закупку, кладовщик — только закупку (без денег).
export function morningSlots(now: Date, role: string): Slot[] {
  const slots = [role === "STOREKEEPER" ? null : dueMorning(now, "MORNING"), dueMorning(now, "MORNING_BUY")];
  return slots.filter((s): s is Slot => s !== null);
}

const atMidnightUtc = (isoDate: string) => new Date(`${isoDate}T00:00:00.000Z`);

// Ставит отчёт одному получателю: снимок (общий для получателей одного магазина, дня, вида и времени) и сообщение в очереди.
export async function queueScheduledReport(c: ScheduleCandidate, slot: Slot, now: Date): Promise<"queued" | "skipped"> {
  return withTenant(c.tenantId, async (tx) => {
    const reportDate = atMidnightUtc(slot.reportDay);
    // Уже получал отчёт такого вида за этот период (в том числе в другое время, если время поменяли): повторно не шлём.
    const windowStart = atMidnightUtc(slot.kind === "WEEKLY" ? addDays(slot.reportDay, -(WEEK_DAYS - 1)) : slot.reportDay);
    const already = await tx.notificationOutbox.findFirst({
      where: { userId: c.userId, status: { in: ["PENDING", "SENDING", "SENT"] }, report: { kind: slot.kind, reportDate: { gte: windowStart } } },
      select: { id: true },
    });
    if (already) return "skipped";

    // Уникальность (магазин, дата, вид, время) — частичный индекс для DAILY/WEEKLY, поэтому findFirst, а не findUnique.
    const key = { storeId: c.storeId, reportDate, kind: slot.kind, slotMinutes: slot.slotMinutes };
    let report = await tx.dailyReport.findFirst({ where: key, select: { id: true } });
    if (!report) {
      const base = { storeId: c.storeId, storeName: c.storeName, reportDate: slot.reportDay, now };
      const snapshot =
        slot.kind === "MORNING"
          ? await buildMorningSnapshot(tx, { ...base, prevDate: addDays(slot.reportDay, -7) })
          : slot.kind === "MORNING_BUY"
            ? await buildBuySnapshot(tx, { ...base, from: addDays(slot.reportDay, -(WINDOW_DAYS - 1)) })
            : await buildSnapshot(tx, { ...base, periodStart: slot.periodStart });
      await tx.dailyReport.createMany({
        data: [
          {
            tenantId: c.tenantId,
            storeId: c.storeId,
            reportDate,
            kind: slot.kind,
            slotMinutes: slot.slotMinutes,
            periodStart: atMidnightUtc(slot.periodStart),
            snapshot: snapshot as unknown as Prisma.InputJsonValue,
          },
        ],
        skipDuplicates: true,
      });
      report = await tx.dailyReport.findFirstOrThrow({ where: key, select: { id: true } });
    }
    const inserted = await tx.notificationOutbox.createMany({ data: [{ tenantId: c.tenantId, reportId: report.id, userId: c.userId }], skipDuplicates: true });
    return inserted.count > 0 ? "queued" : "skipped";
  });
}

export type ScheduleSummary = { candidates: number; due: number; queued: number; errors: number };

// Один проход планировщика: кому пора — тому ставит отчёт. Ошибка одного получателя или магазина не мешает остальным.
export async function runScheduledReports(now: Date = new Date()): Promise<ScheduleSummary> {
  const candidates = await scheduleCandidates();
  const summary: ScheduleSummary = { candidates: candidates.length, due: 0, queued: 0, errors: 0 };
  for (const c of candidates) {
    // Вечерний отчёт (DAILY / WEEKLY) и утренняя сводка независимы: получатель может иметь любую их комбинацию.
    const slots = [dueSlot(now, { mode: c.mode, minutes: c.sendMinutes, weeklyDay: c.weeklyDay }), ...(c.morning ? morningSlots(now, c.role) : [])];
    for (const slot of slots) {
      if (!slot) continue;
      summary.due++;
      try {
        if ((await queueScheduledReport(c, slot, now)) === "queued") summary.queued++;
      } catch (e) {
        summary.errors++;
        console.error("[notifications] scheduled report failed:", sanitizeError(e instanceof Error ? e.message : "error"));
      }
    }
  }
  return summary;
}
