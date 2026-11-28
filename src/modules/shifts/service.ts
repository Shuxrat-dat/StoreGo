import { Prisma } from "@/generated/prisma/client";
import { AppError } from "@/lib/errors";
import { assertCan } from "@/lib/permissions";
import { withTenant, type TenantTx } from "@/lib/tenant-context";
import type { CurrentUser } from "@/modules/auth/service";
import { cashDebtPaymentsTotal, cashRefundsTotal, cashSalesTotal, cashSupplierPaymentsTotal, findOpenShiftOfUser, findRegister, findShift, listRegisters, openShiftsOfStore, shiftSelect } from "./queries";
import { recordAudit } from "@/modules/audit/service";
import { tryEnqueueDailyReport } from "@/modules/notifications/enqueue";
import { tryEnqueueEvent } from "@/modules/notifications/events";
import { closeShiftSchema, openShiftSchema, shiftIdSchema } from "./schema";

type ShiftRow = {
  id: string;
  registerId: string;
  userId: string;
  openedAt: Date;
  closedAt: Date | null;
  openingCash: Prisma.Decimal;
  expectedCash: Prisma.Decimal | null;
  countedCash: Prisma.Decimal | null;
  register: { name: string };
};

function toShiftDto(row: ShiftRow) {
  const closed = row.closedAt && row.expectedCash && row.countedCash;
  return {
    id: row.id,
    registerId: row.registerId,
    registerName: row.register.name,
    userId: row.userId,
    openedAt: row.openedAt.toISOString(),
    closedAt: row.closedAt ? row.closedAt.toISOString() : null,
    openingCash: row.openingCash.toFixed(2),
    // Расхождение = пересчитанная сумма − ожидаемая (минус — недостача).
    ...(closed
      ? {
          expectedCash: row.expectedCash!.toFixed(2),
          countedCash: row.countedCash!.toFixed(2),
          difference: row.countedCash!.minus(row.expectedCash!).toFixed(2),
        }
      : {}),
  };
}

const isUniqueViolation = (e: unknown) =>
  typeof e === "object" && e !== null && (e as { code?: string }).code === "P2002";

// Кассы магазина пользователя (для выбора при открытии смены). busy — касса занята открытой сменой:
// кто и с какого времени (mine — это смена самого пользователя).
export async function getRegisters(actor: CurrentUser) {
  assertCan(actor, "shift.manage");
  if (!actor.storeId) return [];
  const storeId = actor.storeId;
  const { rows, open } = await withTenant(actor.tenantId, async (tx) => ({ rows: await listRegisters(tx, storeId), open: await openShiftsOfStore(tx, storeId) }));
  const byRegister = new Map(open.map((s) => [s.registerId, s]));
  return rows.map((r) => {
    const s = byRegister.get(r.id);
    return { id: r.id, name: r.name, busy: s ? { cashierName: s.user.fullName, openedAt: s.openedAt.toISOString(), mine: s.userId === actor.id } : null };
  });
}

// Текущая открытая смена пользователя или null.
export async function getCurrentShift(actor: CurrentUser) {
  assertCan(actor, "shift.manage");
  const row = await withTenant(actor.tenantId, (tx) => findOpenShiftOfUser(tx, actor.id));
  return row ? toShiftDto(row) : null;
}

// Что именно мешает открыть смену: у пользователя уже есть открытая смена (возможно, в другом окне или на другой кассе)
// или выбранная касса занята другим кассиром. Подробности — без лишних данных: имя кассира и время открытия.
async function explainOpenConflict(actor: CurrentUser, registerId: string): Promise<AppError> {
  try {
    return await withTenant(actor.tenantId, async (tx) => {
      const mine = await findOpenShiftOfUser(tx, actor.id);
      if (mine) {
        return new AppError("CONFLICT", "You already have an open shift", { reason: "OWN_SHIFT_OPEN", registerName: mine.register.name, openedAt: mine.openedAt.toISOString() });
      }
      const busy = await tx.shift.findFirst({ where: { registerId, closedAt: null }, select: { openedAt: true, register: { select: { name: true } }, user: { select: { fullName: true } } } });
      if (busy) {
        return new AppError("CONFLICT", "Register is busy", { reason: "REGISTER_BUSY", registerName: busy.register.name, cashierName: busy.user.fullName, openedAt: busy.openedAt.toISOString() });
      }
      // Смену успели закрыть между попыткой и проверкой: можно повторить.
      return new AppError("CONFLICT", "Shift already open", { reason: "RETRY" });
    });
  } catch {
    return new AppError("CONFLICT", "Shift already open");
  }
}

export async function openShift(actor: CurrentUser, raw: unknown) {
  assertCan(actor, "shift.manage");
  if (!actor.storeId) throw new AppError("VALIDATION_ERROR", "User has no store");
  const storeId = actor.storeId;
  const input = openShiftSchema.parse(raw);
  try {
    const row = await withTenant(actor.tenantId, async (tx) => {
      const register = await findRegister(tx, input.registerId, storeId);
      if (!register) throw new AppError("NOT_FOUND", "Register not found");
      const created = await tx.shift.create({
        data: {
          tenantId: actor.tenantId,
          registerId: register.id,
          userId: actor.id,
          openingCash: input.openingCash,
        },
        select: shiftSelect,
      });
      await recordAudit(tx, actor, { action: "shift.open", entity: "shift", entityId: created.id, details: { registerId: register.id, openingCash: String(input.openingCash) } });
      return created;
    });
    // Уведомление об открытии смены; ошибка очереди открытие не отменяет.
    await tryEnqueueEvent(actor.tenantId, storeId, { event: "shift_open", cashier: actor.fullName, register: row.register.name, openingCash: String(input.openingCash) });
    return toShiftDto(row);
  } catch (e) {
    // Частичные уникальные индексы: одна открытая смена на кассу и на кассира. Клиенту объясняем, какой именно случай.
    if (isUniqueViolation(e)) throw await explainOpenConflict(actor, input.registerId);
    throw e;
  }
}

// Закрытие: ожидаемая сумма = открытие + наличные продажи − наличные возвраты + наличные погашения долга − оплаты поставщикам из кассы;
// расхождение показывается в ответе.
export async function closeShift(actor: CurrentUser, rawId: string, raw: unknown) {
  assertCan(actor, "shift.manage");
  const id = shiftIdSchema.parse(rawId);
  const input = closeShiftSchema.parse(raw);
  const row = await withTenant(actor.tenantId, async (tx) => {
    // FOR UPDATE: дожидаемся идущих продаж смены (они держат FOR SHARE), чтобы ожидаемая сумма их учла.
    await tx.$executeRaw`SELECT id FROM shifts WHERE id = ${id}::uuid FOR UPDATE`;
    const shift = await findShift(tx, id);
    if (!shift) throw new AppError("NOT_FOUND", "Shift not found");
    // Кассир закрывает только свою смену; владелец и администратор — любую.
    if (actor.role === "CASHIER" && shift.userId !== actor.id) throw new AppError("FORBIDDEN", "Forbidden");
    if (shift.closedAt) throw new AppError("CONFLICT", "Shift already closed");

    const expected = shift.openingCash
      .plus(await cashSalesTotal(tx, shift.id))
      .minus(await cashRefundsTotal(tx, shift.id))
      .plus(await cashDebtPaymentsTotal(tx, shift.id))
      .minus(await cashSupplierPaymentsTotal(tx, shift.id));
    const { count } = await tx.shift.updateMany({
      where: { id, closedAt: null },
      data: { closedAt: new Date(), expectedCash: expected, countedCash: input.countedCash },
    });
    if (count === 0) throw new AppError("CONFLICT", "Shift already closed");
    const closed = await findShift(tx, id);
    await recordAudit(tx, actor, {
      action: "shift.close",
      entity: "shift",
      entityId: id,
      details: { expectedCash: expected.toFixed(2), countedCash: String(input.countedCash) },
    });
    return closed!;
  });
  // Ежедневный отчёт в очередь: один на магазин и день, ошибка очереди закрытие смены не отменяет.
  await tryEnqueueDailyReport(actor.tenantId, id);
  return toShiftDto(row);
}

// Для задачи T12: продавать можно только в открытой смене текущего пользователя.
export async function requireOpenShift(tx: TenantTx, actor: CurrentUser, shiftId: string) {
  const shift = await findShift(tx, shiftId);
  if (!shift || shift.closedAt || shift.userId !== actor.id) {
    throw new AppError("VALIDATION_ERROR", "Shift is not open");
  }
  return shift;
}
