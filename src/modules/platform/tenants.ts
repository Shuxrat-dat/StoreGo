import { z } from "zod";
import { prisma } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { PLANS, type Plan } from "@/lib/plans";
import { hashToken } from "@/modules/auth/service";

// Магазины в админке продукта (T7c, D74): список организаций с тарифом и смена тарифа. Доступ к чужим данным только функциями
// базы admin_tenants_list и admin_tenant_set_plan, которые сами проверяют сессию администратора и пишут журнал.
export const TENANTS_PAGE_SIZE = 25;

const emptyToUndefined = (v: unknown) => (v === "" || v === null ? undefined : v);
export const listTenantsSchema = z.object({
  q: z.preprocess(emptyToUndefined, z.string().trim().max(100).optional()),
  page: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(100000).default(1)),
});
export const setPlanSchema = z.object({ plan: z.enum(PLANS) });
export const recordPaymentSchema = z.object({
  amount: z.coerce.number().positive(),
  method: z.enum(["CASH", "CARD", "TRANSFER"]),
  months: z.coerce.number().int().min(1).max(24),
  note: z.string().max(500).optional(),
});
export const setStatusSchema = z.object({
  status: z.enum(["ACTIVE", "SUSPENDED", "CANCELLED"]),
});
const idSchema = z.uuid();

type TenantRow = {
  id: string;
  name: string;
  plan: string;
  status: string;
  store_name: string | null;
  owner_login: string | null;
  owner_name: string | null;
  staff_count: number;
  register_count: number;
  created_at: Date;
  subscription_status?: string | null;
  subscription_end?: Date | null;
};

const toDto = (r: TenantRow) => {
  const subEnd = r.subscription_end ? new Date(r.subscription_end) : null;
  const now = new Date();
  const daysLeft = subEnd ? Math.ceil((subEnd.getTime() - now.getTime()) / (1000 * 60 * 60 * 24)) : null;

  return {
    id: r.id,
    name: r.name,
    plan: r.plan as Plan,
    status: r.status,
    storeName: r.store_name,
    ownerLogin: r.owner_login,
    ownerName: r.owner_name,
    staffCount: r.staff_count,
    registerCount: r.register_count,
    createdAt: r.created_at.toISOString(),
    subscriptionStatus: r.subscription_status ?? "TRIAL",
    subscriptionEnd: subEnd ? subEnd.toISOString() : null,
    daysLeft,
    isBlocked: r.subscription_status === "SUSPENDED" || r.subscription_status === "CANCELLED",
  };
};
export type TenantDto = ReturnType<typeof toDto>;

function tokenHash(token: string | undefined): string {
  if (!token) throw new AppError("UNAUTHENTICATED", "Not authenticated");
  return hashToken(token);
}

function mapDbError(e: unknown): never {
  const message = e instanceof Error ? e.message : "";
  if (message.includes("ADMIN_UNAUTHENTICATED")) throw new AppError("UNAUTHENTICATED", "Not authenticated");
  if (message.includes("TENANT_NOT_FOUND")) throw new AppError("NOT_FOUND", "Tenant not found");
  if (message.includes("TENANT_PLAN_INVALID")) throw new AppError("VALIDATION_ERROR", "Invalid plan");
  if (message.includes("SUBSCRIPTION_PAYMENT_INVALID")) throw new AppError("VALIDATION_ERROR", "Invalid payment amount or duration");
  if (message.includes("SUBSCRIPTION_STATUS_INVALID")) throw new AppError("VALIDATION_ERROR", "Invalid subscription status");
  throw e;
}

const escapeLike = (v: string) => v.replace(/[\\%_]/g, (c) => `\\${c}`);

export async function listTenants(token: string | undefined, raw: unknown) {
  const hash = tokenHash(token);
  const input = listTenantsSchema.parse(raw);
  const pattern = input.q ? `%${escapeLike(input.q)}%` : null;
  try {
    const rows = await prisma.$queryRaw<(TenantRow & { total: bigint })[]>`
      SELECT * FROM admin_tenants_list(${hash}, ${pattern}::text, ${TENANTS_PAGE_SIZE}::int, ${(input.page - 1) * TENANTS_PAGE_SIZE}::int)`;
    return { items: rows.map(toDto), total: rows.length > 0 ? Number(rows[0].total) : 0, page: input.page, pageSize: TENANTS_PAGE_SIZE };
  } catch (e) {
    return mapDbError(e);
  }
}

export async function setTenantPlan(token: string | undefined, rawId: string, raw: unknown) {
  const hash = tokenHash(token);
  const id = idSchema.parse(rawId);
  const input = setPlanSchema.parse(raw);
  try {
    const rows = await prisma.$queryRaw<{ id: string; name: string; plan: string; previous_plan: string }[]>`
      SELECT * FROM admin_tenant_set_plan(${hash}, ${id}::uuid, ${input.plan})`;
    return { id: rows[0].id, name: rows[0].name, plan: rows[0].plan as Plan, previousPlan: rows[0].previous_plan as Plan };
  } catch (e) {
    return mapDbError(e);
  }
}

export async function recordTenantPayment(token: string | undefined, rawId: string, raw: unknown) {
  const hash = tokenHash(token);
  const id = idSchema.parse(rawId);
  const input = recordPaymentSchema.parse(raw);
  try {
    const rows = await prisma.$queryRaw<{ subscription_id: string; status: string; period_start: Date; period_end: Date }[]>`
      SELECT * FROM admin_subscription_record_payment(
        ${hash}, ${id}::uuid, ${input.amount}::numeric, ${input.method}, ${input.months}::int, ${input.note ?? null}
      )`;
    return {
      subscriptionId: rows[0].subscription_id,
      status: rows[0].status,
      periodStart: rows[0].period_start.toISOString(),
      periodEnd: rows[0].period_end.toISOString(),
    };
  } catch (e) {
    return mapDbError(e);
  }
}

export async function setTenantSubscriptionStatus(token: string | undefined, rawId: string, raw: unknown) {
  const hash = tokenHash(token);
  const id = idSchema.parse(rawId);
  const input = setStatusSchema.parse(raw);
  try {
    const rows = await prisma.$queryRaw<{ subscription_id: string; status: string }[]>`
      SELECT * FROM admin_subscription_set_status(${hash}, ${id}::uuid, ${input.status})`;
    return {
      subscriptionId: rows[0].subscription_id,
      status: rows[0].status,
    };
  } catch (e) {
    return mapDbError(e);
  }
}

