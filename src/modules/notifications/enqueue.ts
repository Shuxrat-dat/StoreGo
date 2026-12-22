import type { Prisma } from "@/generated/prisma/client";
import { withTenant } from "@/lib/tenant-context";
import { buildSnapshot, tashkentDate } from "./report";

// Постановка отчёта смены в очередь. Один отчёт на смену, по цифрам этой смены (D50):
// повторный вызов и параллельные закрытия ничего не дублируют, у каждой смены дня — свой отчёт.
export async function enqueueDailyReportForShift(tenantId: string, shiftId: string): Promise<{ created: boolean; recipients: number }> {
  return withTenant(tenantId, async (tx) => {
    const shift = await tx.shift.findUnique({
      where: { id: shiftId },
      select: {
        id: true,
        openedAt: true,
        closedAt: true,
        expectedCash: true,
        countedCash: true,
        user: { select: { fullName: true } },
        register: { select: { storeId: true, store: { select: { name: true } } } },
      },
    });
    if (!shift || !shift.closedAt) return { created: false, recipients: 0 };
    if (await tx.dailyReport.findUnique({ where: { shiftId }, select: { id: true } })) return { created: false, recipients: 0 };

    const storeId = shift.register.storeId;
    // Дата отчёта — по открытию смены (Asia/Tashkent).
    const reportDay = tashkentDate(shift.openedAt);
    const snapshot = await buildSnapshot(tx, {
      storeId,
      storeName: shift.register.store.name,
      reportDate: reportDay,
      shift: {
        id: shift.id,
        openedAt: shift.openedAt,
        closedAt: shift.closedAt,
        cashier: shift.user.fullName,
        expectedCash: shift.expectedCash,
        countedCash: shift.countedCash,
      },
    });
    const inserted = await tx.dailyReport.createMany({
      data: [{ tenantId, storeId, reportDate: new Date(`${reportDay}T00:00:00.000Z`), shiftId, snapshot: snapshot as unknown as Prisma.InputJsonValue }],
      skipDuplicates: true,
    });
    if (inserted.count === 0) return { created: false, recipients: 0 };

    const report = await tx.dailyReport.findUniqueOrThrow({ where: { shiftId }, select: { id: true } });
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
