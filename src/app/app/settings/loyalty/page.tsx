import { redirect } from "next/navigation";
import { BoostersPanel } from "@/components/customers/boosters-panel";
import { LoyaltySettingsForm } from "@/components/customers/customer-forms";
import { PlanLocked } from "@/components/customers/plan-locked";
import { Card, PageBody, PageHeader } from "@/components/ui/page";
import { customersTranslate } from "@/lib/i18n/customers-messages";
import { getLocale } from "@/lib/i18n/server";
import { hasFeature } from "@/lib/plans";
import { getSessionUser } from "@/lib/session";
import { getPosCatalog } from "@/modules/inventory/service";
import { listBoosters } from "@/modules/loyalty/boosters";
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
  const [settings, boosters, catalog] = await Promise.all([getLoyaltySettings(user), listBoosters(user, { all: true }), getPosCatalog(user)]);
  const products = catalog.products.map((p) => ({ id: p.id, name: p.name })).sort((a, b) => a.name.localeCompare(b.name));
  return (
    <PageBody width="md">
      <PageHeader title={t("loyalty.title")} description={t("loyalty.intro")} />
      <Card>
        <LoyaltySettingsForm locale={locale} initial={settings} />
      </Card>
      <Card title={t("boosters.title")} description={t("boosters.intro")}>
        <BoostersPanel locale={locale} boosters={boosters.items} products={products} />
      </Card>
    </PageBody>
  );
}
