import { prisma } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { normalizePlan, type Plan } from "@/lib/plans";
import { withTenant } from "@/lib/tenant-context";

export const SUBSCRIPTION_STATUSES = ["TRIAL", "ACTIVE", "PAST_DUE", "SUSPENDED", "CANCELLED"] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

export type SubscriptionDetails = {
  id: string;
  tenantId: string;
  status: SubscriptionStatus;
  plan: Plan;
  currentPeriodStart: string;
  currentPeriodEnd: string;
  trialEndsAt: string | null;
  graceDays: number;
  daysLeft: number;
  isBlocked: boolean;
  isPastDue: boolean;
};

export async function getSubscriptionDetails(tenantId: string): Promise<SubscriptionDetails | null> {
  // Запрос выполняется через withTenant для RLS-изоляции
  return withTenant(tenantId, async (tx) => {
    const sub = await tx.subscription.findUnique({
      where: { tenantId },
      include: { tenant: { select: { plan: true } } },
    });
    if (!sub) return null;

    const now = new Date();
    const end = new Date(sub.currentPeriodEnd);
    const graceEnd = new Date(end.getTime() + sub.graceDays * 24 * 60 * 60 * 1000);

    let status = sub.status as SubscriptionStatus;

    // Автоматический переход статусов по времени
    if (status === "TRIAL" && now > end) {
      status = "SUSPENDED";
      await tx.subscription.update({ where: { id: sub.id }, data: { status: "SUSPENDED" } });
    } else if (status === "ACTIVE" && now > end) {
      if (now <= graceEnd) {
        status = "PAST_DUE";
        await tx.subscription.update({ where: { id: sub.id }, data: { status: "PAST_DUE" } });
      } else {
        status = "SUSPENDED";
        await tx.subscription.update({ where: { id: sub.id }, data: { status: "SUSPENDED" } });
      }
    } else if (status === "PAST_DUE" && now > graceEnd) {
      status = "SUSPENDED";
      await tx.subscription.update({ where: { id: sub.id }, data: { status: "SUSPENDED" } });
    }

    const msLeft = end.getTime() - now.getTime();
    const daysLeft = Math.ceil(msLeft / (1000 * 60 * 60 * 24));
    const isBlocked = status === "SUSPENDED" || status === "CANCELLED";
    const isPastDue = status === "PAST_DUE";

    return {
      id: sub.id,
      tenantId: sub.tenantId,
      status,
      plan: normalizePlan(sub.tenant.plan),
      currentPeriodStart: sub.currentPeriodStart.toISOString(),
      currentPeriodEnd: sub.currentPeriodEnd.toISOString(),
      trialEndsAt: sub.trialEndsAt ? sub.trialEndsAt.toISOString() : null,
      graceDays: sub.graceDays,
      daysLeft,
      isBlocked,
      isPastDue,
    };
  });
}

// Проверка блокировки: касса и запись данных не работают, если подписка заблокирована
export async function assertSubscriptionNotBlocked(tenantId: string): Promise<void> {
  const details = await getSubscriptionDetails(tenantId);
  if (!details) return; // Старые магазины без подписки не блокируем
  if (details.isBlocked) {
    throw new AppError("FORBIDDEN", "Подписка магазина приостановлена из-за неуплаты", {
      reason: "SUBSCRIPTION_BLOCKED",
      status: details.status,
      periodEnd: details.currentPeriodEnd,
    });
  }
}

// История оплат подписки для владельца в кабинете
export async function getSubscriptionPaymentHistory(tenantId: string) {
  return withTenant(tenantId, async (tx) => {
    const payments = await tx.subscriptionPayment.findMany({
      where: { tenantId },
      orderBy: { createdAt: "desc" },
      take: 50,
    });
    return payments.map((p) => ({
      id: p.id,
      amount: p.amount.toString(),
      currency: p.currency,
      method: p.method,
      periodStart: p.periodStart.toISOString(),
      periodEnd: p.periodEnd.toISOString(),
      note: p.note,
      createdAt: p.createdAt.toISOString(),
    }));
  });
}
