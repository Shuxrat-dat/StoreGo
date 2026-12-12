import { AppError } from "@/lib/errors";

// Тарифы (D30, состав подтверждён владельцем 30.10.2026, D67): START — обычный, BUSINESS — плюс клиентская база,
// PRO — плюс клиентская база и онлайн-магазин. Единственное место, где решается «функция или лимит доступны на тарифе».
// Оплаты и блокировок за неуплату нет (FR-06, будущее).
export const PLANS = ["START", "BUSINESS", "PRO"] as const;
export type Plan = (typeof PLANS)[number];
export const DEFAULT_PLAN: Plan = "START";

export const FEATURES = ["customers", "storefront"] as const;
export type Feature = (typeof FEATURES)[number];

export const LIMIT_KEYS = ["staff", "registers"] as const;
export type LimitKey = (typeof LIMIT_KEYS)[number];

// Лимиты: число сотрудников считается вместе с владельцем (только активные), касс — все кассы магазина.
// null — без лимита. Значения BUSINESS (5 сотрудников, 3 кассы) — рабочие цифры, меняются одной строкой здесь (Q16–Q17).
export const PLAN_LIMITS: Record<Plan, Record<LimitKey, number | null>> = {
  START: { staff: 2, registers: 1 },
  BUSINESS: { staff: 5, registers: 3 },
  PRO: { staff: null, registers: null },
};

// Какой тариф нужен функции минимум.
export const FEATURE_MIN_PLAN: Record<Feature, Plan> = {
  customers: "BUSINESS",
  storefront: "PRO",
};

// Неизвестное или пустое значение (старые записи, ручная правка БД) считается самым младшим тарифом: безопаснее отказать, чем отдать лишнее.
export function normalizePlan(value: string | null | undefined): Plan {
  return (PLANS as readonly string[]).includes(value ?? "") ? (value as Plan) : DEFAULT_PLAN;
}

const rank = (plan: Plan) => PLANS.indexOf(plan);

export function hasFeature(plan: Plan, feature: Feature): boolean {
  return rank(plan) >= rank(FEATURE_MIN_PLAN[feature]);
}

export function limitFor(plan: Plan, key: LimitKey): number | null {
  return PLAN_LIMITS[plan][key];
}

// Функция недоступна на тарифе: 403 с причиной PLAN_FEATURE и тарифом, который нужен.
export function assertFeature(plan: Plan, feature: Feature): void {
  if (!hasFeature(plan, feature)) {
    throw new AppError("FORBIDDEN", "Feature is not available on this plan", {
      reason: "PLAN_FEATURE",
      feature,
      requiredPlan: FEATURE_MIN_PLAN[feature],
    });
  }
}

// current — сколько уже есть; проверяется возможность добавить ещё одного (current + 1 не больше лимита).
export function assertWithinLimit(plan: Plan, key: LimitKey, current: number): void {
  const limit = limitFor(plan, key);
  if (limit !== null && current >= limit) {
    throw new AppError("CONFLICT", "Plan limit reached", { reason: "PLAN_LIMIT", limit: key, max: limit, plan });
  }
}

// Цены тарифов в сумах/месяц (FR-06, D92). Единственное место; админка и отчёты берут цены отсюда.
export const PLAN_PRICES: Record<Plan, number> = {
  START: 100_000,
  BUSINESS: 200_000,
  PRO: 400_000,
};

// Пробный период (дней) и grace period (дней после окончания оплаченного периода).
export const TRIAL_DAYS = 3;
export const GRACE_DAYS = 3;

