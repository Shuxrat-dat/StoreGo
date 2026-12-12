import { AlertTriangle, Clock } from "lucide-react";
import type { SubscriptionDetails } from "@/modules/subscriptions/service";

export function SubscriptionBanner({ sub }: { sub: SubscriptionDetails | null }) {
  if (!sub) return null;

  if (sub.isBlocked) {
    return (
      <div className="flex items-center gap-3 border-b border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
        <AlertTriangle className="h-5 w-5 shrink-0 text-red-600 dark:text-red-400" />
        <div className="flex-1">
          <span className="font-semibold">Подписка приостановлена: </span>
          Срок действия истёк. Проведение продаж на кассе заблокировано. Для продления свяжитесь с поддержкой.
        </div>
      </div>
    );
  }

  if (sub.isPastDue) {
    return (
      <div className="flex items-center gap-3 border-b border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-300">
        <Clock className="h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
        <div className="flex-1">
          <span className="font-semibold">Льготный период: </span>
          Оплаченный срок завершился. До блокировки кассы осталось{" "}
          <span className="font-bold">{sub.graceDays} дн.</span> Пожалуйста, продлите подписку.
        </div>
      </div>
    );
  }

  if (sub.daysLeft <= 3 && sub.daysLeft >= 0) {
    return (
      <div className="flex items-center gap-3 border-b border-blue-200 bg-blue-50 px-4 py-2.5 text-sm text-blue-800 dark:border-blue-900/50 dark:bg-blue-950/40 dark:text-blue-300">
        <Clock className="h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" />
        <div className="flex-1">
          {sub.status === "TRIAL" ? "Пробный период" : "Подписка"} заканчивается через{" "}
          <span className="font-bold">{sub.daysLeft === 0 ? "сегодня" : `${sub.daysLeft} дн.`}</span>
        </div>
      </div>
    );
  }

  return null;
}
