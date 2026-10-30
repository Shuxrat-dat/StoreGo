import type { Role } from "@/generated/prisma/client";
import { AppError } from "@/lib/errors";
import { assertCan, can } from "@/lib/permissions";
import { assertWithinLimit, normalizePlan } from "@/lib/plans";
import { withTenant, type TenantTx } from "@/lib/tenant-context";
import { hashPassword, type CurrentUser } from "@/modules/auth/service";
import { createStaffSchema, staffIdSchema, updateStaffSchema } from "./schema";

const select = { id: true, login: true, fullName: true, role: true, isActive: true, refundAllowed: true } as const;
type Row = { id: string; login: string; fullName: string; role: Role; isActive: boolean; refundAllowed: boolean };

const isUniqueViolation = (e: unknown) =>
  (typeof e === "object" && e !== null && (e as { code?: string }).code === "P2002") || String(e).includes("users_login_key");

// Лимит активных сотрудников по тарифу (владелец считается). Строка магазина блокируется до конца транзакции,
// чтобы два одновременных запроса не обошли лимит.
async function assertStaffSlot(tx: TenantTx, tenantId: string) {
  const rows = await tx.$queryRaw<{ plan: string }[]>`SELECT plan FROM tenants WHERE id = ${tenantId}::uuid FOR UPDATE`;
  const active = await tx.user.count({ where: { isActive: true } });
  assertWithinLimit(normalizePlan(rows[0]?.plan), "staff", active);
}

// Можно ли этому пользователю управлять сотрудником: не собой, не владельцем, и по матрице users.manage.
function manageable(actor: CurrentUser, row: Pick<Row, "id" | "role">): boolean {
  return row.id !== actor.id && row.role !== "OWNER" && can(actor, "users.manage", { targetRole: row.role });
}

// Ответ без хэша пароля. manageable — показывать ли кнопки управления; self — это сам пользователь.
function toDto(actor: CurrentUser, row: Row) {
  return {
    id: row.id,
    login: row.login,
    fullName: row.fullName,
    role: row.role,
    isActive: row.isActive,
    refundAllowed: row.refundAllowed,
    self: row.id === actor.id,
    manageable: manageable(actor, row),
  };
}

export type StaffDto = ReturnType<typeof toDto>;

// Сотрудники магазина. Владелец видит всех, администратор — только тех, кем может управлять.
export async function listStaff(actor: CurrentUser) {
  assertCan(actor, "users.manage", { targetRole: "CASHIER" });
  if (!actor.storeId) return { items: [] as StaffDto[] };
  const storeId = actor.storeId;
  const rows = await withTenant(actor.tenantId, (tx) =>
    tx.user.findMany({ where: { storeId }, select, orderBy: [{ role: "asc" }, { fullName: "asc" }] }),
  );
  const items = rows.map((r) => toDto(actor, r)).filter((d) => actor.role === "OWNER" || d.manageable);
  return { items };
}

export async function createStaff(actor: CurrentUser, raw: unknown) {
  const input = createStaffSchema.parse(raw);
  assertCan(actor, "users.manage", { targetRole: input.role });
  if (!actor.storeId) throw new AppError("VALIDATION_ERROR", "User has no store");
  const storeId = actor.storeId;
  const passwordHash = await hashPassword(input.password);
  try {
    const row = await withTenant(actor.tenantId, async (tx) => {
      await assertStaffSlot(tx, actor.tenantId);
      return tx.user.create({
        data: { tenantId: actor.tenantId, storeId, login: input.login, passwordHash, fullName: input.fullName, role: input.role },
        select,
      });
    });
    return toDto(actor, row);
  } catch (e) {
    if (isUniqueViolation(e)) throw new AppError("CONFLICT", "Login is already taken");
    throw e;
  }
}

// Изменение сотрудника: имя, роль (только владелец), активность, новый пароль.
// Отключение и смена пароля закрывают его сессии. Себя и владельца изменить нельзя.
export async function updateStaff(actor: CurrentUser, rawId: string, raw: unknown) {
  const id = staffIdSchema.parse(rawId);
  const input = updateStaffSchema.parse(raw);
  const passwordHash = input.password !== undefined ? await hashPassword(input.password) : undefined;
  return withTenant(actor.tenantId, async (tx) => {
    const target = await tx.user.findUnique({ where: { id }, select: { ...select, storeId: true } });
    if (!target || target.storeId !== actor.storeId) throw new AppError("NOT_FOUND", "User not found");
    if (target.id === actor.id) throw new AppError("FORBIDDEN", "Cannot modify yourself");
    if (target.role === "OWNER") throw new AppError("FORBIDDEN", "Cannot modify the owner");
    assertCan(actor, "users.manage", { targetRole: target.role });
    if (input.role !== undefined && actor.role !== "OWNER") throw new AppError("FORBIDDEN", "Only the owner can change roles");

    // Включить отключённого сотрудника можно, только если в тарифе есть место.
    if (input.isActive === true && !target.isActive) await assertStaffSlot(tx, actor.tenantId);

    const row = await tx.user.update({
      where: { id },
      data: {
        ...(input.fullName !== undefined ? { fullName: input.fullName } : {}),
        ...(input.role !== undefined ? { role: input.role } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        ...(passwordHash !== undefined ? { passwordHash } : {}),
      },
      select,
    });
    if (input.isActive === false || passwordHash !== undefined) await tx.session.deleteMany({ where: { userId: id } });
    return toDto(actor, row);
  });
}

// DELETE /users/:id — деактивация (данные и история остаются).
export const deactivateStaff = (actor: CurrentUser, rawId: string) => updateStaff(actor, rawId, { isActive: false });
