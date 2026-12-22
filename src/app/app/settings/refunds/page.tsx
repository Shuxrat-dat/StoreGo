import { redirect } from "next/navigation";
import { RefundPermissions } from "@/components/receipts/refund-permissions";
import { PageBody, PageHeader } from "@/components/ui/page";
import { getRefundT } from "@/lib/i18n/refund-server";
import { getSessionUser } from "@/lib/session";
import { listRefundCashiers } from "@/modules/sales/refund-service";

// Выдача и отзыв разрешения на возвраты кассирам. Страница только для владельца; сервер проверяет роль ещё раз.
export default async function RefundPermissionsPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (user.role !== "OWNER") redirect("/app");
  const { t, locale } = await getRefundT();
  const { items } = await listRefundCashiers(user);

  return (
    <PageBody width="md">
      <PageHeader title={t("perm.title")} description={t("perm.intro")} />
      <RefundPermissions locale={locale} cashiers={items} />
    </PageBody>
  );
}
