import { Lock } from "lucide-react";
import Link from "next/link";
import { Card } from "@/components/ui/page";
import type { Locale } from "@/lib/i18n/config";
import { customersTranslate } from "@/lib/i18n/customers-messages";
import type { Plan } from "@/lib/plans";

// Раздел недоступен на тарифе: вместо страницы показываем, какой тариф нужен. Сервер всё равно проверяет тариф (D67).
export function PlanLocked({ locale, plan }: { locale: Locale; plan: Plan }) {
  const t = (key: Parameters<typeof customersTranslate>[1], vars?: Record<string, string | number>) => customersTranslate(locale, key, vars);
  return (
    <Card>
      <div className="flex flex-col items-center gap-3 py-8 text-center">
        <span className="flex size-12 items-center justify-center rounded-full bg-pos-primary-soft text-pos-primary">
          <Lock className="size-6" aria-hidden />
        </span>
        <p className="text-lg font-bold">{t("locked.title")}</p>
        <p className="max-w-md text-sm text-pos-muted">{t("locked.text", { plan })}</p>
        <Link href="/app/settings/plan" className="inline-flex h-11 items-center rounded-xl bg-pos-primary px-4 text-sm font-semibold text-white hover:brightness-110">
          {t("locked.link")}
        </Link>
      </div>
    </Card>
  );
}
