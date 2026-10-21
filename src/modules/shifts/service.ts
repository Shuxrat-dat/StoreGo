import { Prisma } from "@/generated/prisma/client";
import { AppError } from "@/lib/errors";
import { assertCan } from "@/lib/permissions";
import { withTenant, type TenantTx } from "@/lib/tenant-context";
import type { CurrentUser } from "@/modules/auth/service";
import { cashRefundsTotal, cashSalesTotal, findOpenShiftOfUser, findRegister, findShift, listRegisters, shiftSelect } from "./queries";
import { tryEnqueueDailyReport } from "@/modules/notifications/enqueue";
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

// Кассы магазина пользователя (для выбора при открытии смены).
export async function getRegisters(actor: CurrentUser) {
  assertCan(actor, "shift.manage");
  if (!actor.storeId) return [];
  const storeId = actor.storeId;
  const rows = await withTenant(actor.tenantId, (tx) => listRegisters(tx, storeId));
  return rows.map((r) => ({ id: r.id, name: r.name }));
}

// Текущая открытая смена пользователя или null.
export async function getCurrentShift(actor: CurrentUser) {
  assertCan(actor, "shift.manage");
  const row = await withTenant(actor.tenantId, (tx) => findOpenShiftOfUser(tx, actor.id));
  return row ? toShiftDto(row) : null;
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
      return tx.shift.create({
        data: {
          tenantId: actor.tenantId,
          registerId: register.id,
          userId: actor.id,
          openingCash: input.openingCash,
        },
        select: shiftSelect,
      });
    });
    return toShiftDto(row);
  } catch (e) {
    // Частичные уникальные индексы: одна открытая смена на кассу и на кассира.
    if (isUniqueViolation(e)) throw new AppError("CONFLICT", "Shift already open");
    throw e;
  }
}

// Закрытие: ожидаемая сумма = открытие + наличные продажи смены; расхождение показывается в ответе.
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

    const expected = shift.openingCash.plus(await cashSalesTotal(tx, shift.id)).minus(await cashRefundsTotal(tx, shift.id));
    const { count } = await tx.shift.updateMany({
      where: { id, closedAt: null },
      data: { closedAt: new Date(), expectedCash: expected, countedCash: input.countedCash },
    });
    if (count === 0) throw new AppError("CONFLICT", "Shift already closed");
    const closed = await findShift(tx, id);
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
