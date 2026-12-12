import { redirect } from "next/navigation";
import { navFor } from "@/components/shell/nav";
import { OfficeShell } from "@/components/shell/office-shell";
import { canUseOffice, POS_HOME } from "@/lib/app-home";
import type { MessageKey } from "@/lib/i18n/messages";
import { getT } from "@/lib/i18n/server";
import { getSessionUser } from "@/lib/session";
import { SubscriptionBanner } from "@/components/shell/subscription-banner";
import { getSubscriptionDetails } from "@/modules/subscriptions/service";
import { getPlanOf } from "@/modules/tenants/service";

// Общая оболочка кабинета: панель слева. Касса — отдельное приложение /pos со своей оболочкой.
export default async function AppLayout({ children }: LayoutProps<"/app">) {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  // Кассир работает только в приложении «Касса» (D66).
  if (!canUseOffice(user)) redirect(POS_HOME);
  const { t, locale } = await getT();
  const plan = await getPlanOf(user);
  const sub = await getSubscriptionDetails(user.tenantId);
  return (
    <OfficeShell
      locale={locale}
      items={navFor(user, plan)}
      userName={user.fullName}
      roleLabel={t(`role.${user.role}` as MessageKey)}
      storeName={user.storeName ?? ""}
    >
      <SubscriptionBanner sub={sub} />
      {children}
    </OfficeShell>
  );
}
