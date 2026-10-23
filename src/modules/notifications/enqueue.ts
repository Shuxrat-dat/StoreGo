import type { Prisma } from "@/generated/prisma/client";
import { withTenant } from "@/lib/tenant-context";
import { buildSnapshot, tashkentDate } from "./report";

// Постановка ежедневного отчёта в очередь. Один отчёт на магазин и дату (по открытию смены):
// повторный вызов, вторая смена того же дня и параллельные закрытия ничего не дублируют.
export async function enqueueDailyReportForShift(tenantId: string, shiftId: string): Promise<{ created: boolean; recipients: number }> {
  return withTenant(tenantId, async (tx) => {
    const shift = await tx.shift.findUnique({
      where: { id: shiftId },
      select: { id: true, openedAt: true, closedAt: true, register: { select: { storeId: true, store: { select: { name: true } } } } },
    });
    if (!shift || !shift.closedAt) return { created: false, recipients: 0 };

    const storeId = shift.register.storeId;
    const reportDay = tashkentDate(shift.openedAt);
    const reportDate = new Date(`${reportDay}T00:00:00.000Z`);
    if (await tx.dailyReport.findUnique({ where: { storeId_reportDate_kind_slotMinutes: { storeId, reportDate, kind: "SHIFT_CLOSE", slotMinutes: 0 } }, select: { id: true } })) {
      return { created: false, recipients: 0 };
    }

    const snapshot = await buildSnapshot(tx, { storeId, storeName: shift.register.store.name, reportDate: reportDay });
    const inserted = await tx.dailyReport.createMany({
      data: [{ tenantId, storeId, reportDate, shiftId, snapshot: snapshot as unknown as Prisma.InputJsonValue }],
      skipDuplicates: true,
    });
    if (inserted.count === 0) return { created: false, recipients: 0 };

    const report = await tx.dailyReport.findUniqueOrThrow({ where: { storeId_reportDate_kind_slotMinutes: { storeId, reportDate, kind: "SHIFT_CLOSE", slotMinutes: 0 } }, select: { id: true } });
    // Получатели: владелец, администраторы и кладовщики с разрешением, у которых подключён Telegram. Кассиры не получают никогда.
    const recipients = await tx.notificationRecipient.findMany({
      where: {
        enabled: true,
        // Сообщение после закрытия смены — только тем, кто выбрал этот режим; остальные получают отчёт по расписанию.
        scheduleMode: "SHIFT_CLOSE",
        chatId: { not: null },
        user: { isActive: true, storeId, role: { in: ["OWNER", "ADMIN", "STOREKEEPER"] } },
      },
      select: { userId: true },
    });
    await tx.notificationOutbox.createMany({
      data: recipients.map((r) => ({ tenantId, reportId: report.id, userId: r.userId })),
      skipDuplicates: true,
    });
    return { created: true, recipients: recipients.length };
  });
}

// Для закрытия смены: ошибка очереди (БД, снимок) закрытие не отменяет, её доделает рабочий процесс.
export async function tryEnqueueDailyReport(tenantId: string, shiftId: string): Promise<void> {
  try {
    await enqueueDailyReportForShift(tenantId, shiftId);
  } catch (e) {
    console.error("[notifications] enqueue failed:", e instanceof Error ? e.message.slice(0, 200) : "unknown error");
  }
}
