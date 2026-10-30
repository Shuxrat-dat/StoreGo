import { redirect } from "next/navigation";
import { LoyaltySettingsForm } from "@/components/customers/customer-forms";
import { PlanLocked } from "@/components/customers/plan-locked";
import { Card, PageBody, PageHeader } from "@/components/ui/page";
import { customersTranslate } from "@/lib/i18n/customers-messages";
import { getLocale } from "@/lib/i18n/server";
import { hasFeature } from "@/lib/plans";
import { getSessionUser } from "@/lib/session";
import { getLoyaltySettings } from "@/modules/loyalty/service";
import { getPlanOf } from "@/modules/tenants/service";

// Настройки монет клиентов (K2a): только владелец; тариф BUSINESS и выше.
export default async function LoyaltySettingsPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (user.role !== "OWNER") redirect("/app");
  const locale = await getLocale();
  const t = (key: Parameters<typeof customersTranslate>[1]) => customersTranslate(locale, key);
  const plan = await getPlanOf(user);
  if (!hasFeature(plan, "customers")) {
    return (
      <PageBody width="md">
        <PageHeader title={t("loyalty.title")} />
        <PlanLocked locale={locale} plan={plan} />
      </PageBody>
    );
  }
  const settings = await getLoyaltySettings(user);
  return (
    <PageBody width="md">
      <PageHeader title={t("loyalty.title")} description={t("loyalty.intro")} />
      <Card>
        <LoyaltySettingsForm locale={locale} initial={settings} />
      </Card>
    </PageBody>
  );
}
