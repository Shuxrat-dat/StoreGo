import { redirect } from "next/navigation";
import { ReceiptsScreen } from "@/components/receipts/receipts-screen";
import { PageBody, PageHeader } from "@/components/ui/page";
import { getRefundT } from "@/lib/i18n/refund-server";
import { can } from "@/lib/permissions";
import { getSessionUser } from "@/lib/session";
import { getRefundAccess, refundedTotals } from "@/modules/sales/refund-service";
import { listSales } from "@/modules/sales/service";
import { getCurrentShift } from "@/modules/shifts/service";

// Чеки магазина и возвраты. Владелец и администратор видят все чеки, кассир — чеки своих смен.
export default async function ReceiptsPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!can(user, "revenue.view", { shiftOwnerId: user.id })) redirect("/app");
  const { t, locale } = await getRefundT();

  const [sales, canRefund, shift] = await Promise.all([
    listSales(user, {}),
    getRefundAccess(user),
    can(user, "shift.manage") ? getCurrentShift(user) : Promise.resolve(null),
  ]);
  const refunded = await refundedTotals(user, sales.items.map((s) => s.id));

  return (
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
  );
}
