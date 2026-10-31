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
};

const toDto = (r: TenantRow) => ({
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
});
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
