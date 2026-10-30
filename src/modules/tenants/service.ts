import { assertCan } from "@/lib/permissions";
import { assertFeature, FEATURES, hasFeature, limitFor, normalizePlan, PLANS, type Feature, type Plan } from "@/lib/plans";
import { withTenant, type TenantTx } from "@/lib/tenant-context";
import type { CurrentUser } from "@/modules/auth/service";

// Страница «Тариф» (T7b): текущий тариф, лимиты и сколько уже занято. Видят владелец и администратор.
export async function getPlanSummary(actor: CurrentUser) {
  assertCan(actor, "users.manage", { targetRole: "CASHIER" });
  const { plan: rawPlan, staff, registers } = await withTenant(actor.tenantId, async (tx) => {
    const tenant = await tx.tenant.findUnique({ where: { id: actor.tenantId }, select: { plan: true } });
    return {
      plan: tenant?.plan,
      staff: await tx.user.count({ where: { isActive: true } }),
      registers: await tx.register.count(),
    };
  });
  const plan = normalizePlan(rawPlan);
  return {
    plan,
    plans: PLANS.map((p) => ({
      plan: p,
      staffLimit: limitFor(p, "staff"),
      registersLimit: limitFor(p, "registers"),
      features: Object.fromEntries(FEATURES.map((f) => [f, hasFeature(p, f)])) as Record<Feature, boolean>,
    })),
    usage: { staff, registers },
  };
}

// Тариф магазина внутри уже открытой транзакции (RLS по tenant).
export async function getTenantPlan(tx: TenantTx, tenantId: string): Promise<Plan> {
  const tenant = await tx.tenant.findUnique({ where: { id: tenantId }, select: { plan: true } });
  return normalizePlan(tenant?.plan);
}

// Для сервисов функций старших тарифов: 403 PLAN_FEATURE, если на тарифе магазина функции нет.
export async function assertTenantFeature(tx: TenantTx, tenantId: string, feature: Feature): Promise<void> {
  assertFeature(await getTenantPlan(tx, tenantId), feature);
}

// Для страниц: какой тариф у магазина пользователя.
export async function getPlanOf(actor: CurrentUser): Promise<Plan> {
  return withTenant(actor.tenantId, (tx) => getTenantPlan(tx, actor.tenantId));
}
