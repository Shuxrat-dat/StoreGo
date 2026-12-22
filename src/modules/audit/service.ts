import type { Prisma } from "@/generated/prisma/client";
import { assertCan } from "@/lib/permissions";
import { withTenant, type TenantTx } from "@/lib/tenant-context";
import type { CurrentUser } from "@/modules/auth/service";
import { listAuditSchema, type AuditAction } from "./schema";

const TASHKENT = "+05:00"; // без перехода на летнее время
const SECRET_KEY = /pass|token|secret|hash/i;

type Who = Pick<CurrentUser, "id" | "tenantId">;

export type AuditEntry = {
  action: AuditAction;
  entity: string;
  entityId?: string | null;
  details?: Record<string, string | number | boolean | null>;
};

// Запись в той же транзакции, что и сама операция: нет операции — нет записи, и наоборот.
// Пароли, токены и хэши в журнал не попадают, даже если их передали по ошибке.
export async function recordAudit(tx: TenantTx, who: Who, entry: AuditEntry): Promise<void> {
  const details = Object.fromEntries(Object.entries(entry.details ?? {}).filter(([key]) => !SECRET_KEY.test(key)));
  await tx.auditLog.create({
    data: {
      tenantId: who.tenantId,
      userId: who.id,
      action: entry.action,
      entity: entry.entity,
      entityId: entry.entityId ?? null,
      details,
    },
  });
}

// Запись вне чужой транзакции (вход, копия чека): сбой журнала не отменяет саму операцию, но попадает в лог сервера.
export async function recordAuditSafe(who: Who, entry: AuditEntry): Promise<void> {
  try {
    await withTenant(who.tenantId, (tx) => recordAudit(tx, who, entry));
  } catch (e) {
    console.error("audit: record failed", entry.action, e);
  }
}

const startOfDay = (day: string) => new Date(`${day}T00:00:00${TASHKENT}`);
const dayAfter = (day: string) => new Date(startOfDay(day).getTime() + 24 * 60 * 60 * 1000);

// Просмотр журнала: владелец и администратор (audit.view). Новые записи сверху, следующая страница — по `before`.
export async function listAudit(actor: CurrentUser, raw: unknown) {
  assertCan(actor, "audit.view");
  const q = listAuditSchema.parse(raw);

  const upper = [q.to ? dayAfter(q.to) : null, q.before ? new Date(q.before) : null].filter((d): d is Date => d !== null);
  const createdAt: Prisma.DateTimeFilter = {};
  if (q.from) createdAt.gte = startOfDay(q.from);
  if (upper.length) createdAt.lt = new Date(Math.min(...upper.map((d) => d.getTime())));

  const rows = await withTenant(actor.tenantId, (tx) =>
    tx.auditLog.findMany({
      where: { userId: q.userId, action: q.action, createdAt: Object.keys(createdAt).length ? createdAt : undefined },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: q.limit + 1,
      include: { user: { select: { fullName: true, login: true, role: true } } },
    }),
  );
  const page = rows.slice(0, q.limit);
  return {
    items: page.map((r) => ({
      id: r.id,
      action: r.action,
      entity: r.entity,
      entityId: r.entityId,
      details: r.details,
      createdAt: r.createdAt.toISOString(),
      user: { id: r.userId, fullName: r.user.fullName, login: r.user.login, role: r.user.role },
    })),
    // Следующая страница: передать как `before`.
    nextBefore: rows.length > q.limit ? page[page.length - 1].createdAt.toISOString() : null,
  };
}
