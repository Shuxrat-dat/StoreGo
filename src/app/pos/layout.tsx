import { redirect } from "next/navigation";
import { SubscriptionBlockedScreen } from "@/components/kassa/subscription-blocked";
import { canUsePos, OFFICE_HOME, POS_HOME } from "@/lib/app-home";
import { getSessionUser } from "@/lib/session";
import { getSubscriptionDetails } from "@/modules/subscriptions/service";

// Приложение «Касса» (D66): своя оболочка, без разделов кабинета. Права проверяются и в сервисах.
export default async function PosLayout({ children }: LayoutProps<"/pos">) {
  const user = await getSessionUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(POS_HOME)}`);
  // Кладовщику касса и смены недоступны.
  if (!canUsePos(user)) redirect(OFFICE_HOME);

  // Проверка активности подписки
  const sub = await getSubscriptionDetails(user.tenantId);
  if (sub?.isBlocked) {
    return (
      <SubscriptionBlockedScreen
        storeName={user.storeName ?? "StoreGo"}
        isOwnerOrAdmin={user.role === "OWNER" || user.role === "ADMIN"}
      />
    );
  }

  return <>{children}</>;
}
