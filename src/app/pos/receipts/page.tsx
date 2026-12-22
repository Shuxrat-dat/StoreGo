import { redirect } from "next/navigation";
import { Sidebar } from "@/components/kassa/sidebar";
import { ReceiptsScreen } from "@/components/receipts/receipts-screen";
import { PageBody, PageHeader } from "@/components/ui/page";
import { canUsePos, OFFICE_HOME } from "@/lib/app-home";
import { getRefundT } from "@/lib/i18n/refund-server";
import { getSessionUser } from "@/lib/session";
import {
  getRefundAccess,
  refundedTotals,
} from "@/modules/sales/refund-service";
import { listSales } from "@/modules/sales/service";
import { getCurrentShift } from "@/modules/shifts/service";

// Чеки и возвраты внутри кассы: кассир видит чеки своих смен (фильтр — в сервисе), остальные — все.
export default async function PosReceiptsPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  // Макет и страница выполняются параллельно: проверка макета не останавливает запросы страницы.
  if (!canUsePos(user)) redirect(OFFICE_HOME);
  const { t, locale } = await getRefundT();

  const [sales, canRefund, shift] = await Promise.all([
    listSales(user, {}),
    getRefundAccess(user),
    getCurrentShift(user),
  ]);
  const refunded = await refundedTotals(
    user,
    sales.items.map((s) => s.id),
  );

  return (
    <div className="pos-root fixed inset-0 z-50 flex overflow-hidden bg-pos-canvas text-pos-ink">
      <Sidebar
        storeName={user.storeName ?? ""}
        userName={user.fullName}
        shift={shift}
      />
      <main className="min-w-0 flex-1 overflow-y-auto pt-14 md:pt-0">
        <PageBody width="md">
          <PageHeader title={t("title")} />
          <ReceiptsScreen
            locale={locale}
            storeName={user.storeName ?? ""}
            sales={sales.items}
            refunded={refunded}
            canRefund={canRefund}
            shiftId={shift?.id ?? null}
          />
        </PageBody>
      </main>
    </div>
  );
}
