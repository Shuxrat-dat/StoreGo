import { redirect } from "next/navigation";
import { StaffPanel } from "@/components/staff/staff-panel";
import { PageBody, PageHeader } from "@/components/ui/page";
import { getStaffT } from "@/lib/i18n/staff-server";
import { can } from "@/lib/permissions";
import { getSessionUser } from "@/lib/session";
import { listStaff } from "@/modules/staff/service";

// Сотрудники магазина. Владелец создаёт администратора, кассира и кладовщика; администратор — только кассира и кладовщика.
export default async function StaffPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!can(user, "users.manage", { targetRole: "CASHIER" })) redirect("/app");
  const { t, locale } = await getStaffT();
  const { items } = await listStaff(user);
  const isOwner = user.role === "OWNER";

  return (
    <PageBody>
      <PageHeader title={t("title")} description={t("intro")} />
      <StaffPanel
        locale={locale}
        rows={items}
        creatableRoles={isOwner ? ["ADMIN", "CASHIER", "STOREKEEPER"] : ["CASHIER", "STOREKEEPER"]}
        canChangeRole={isOwner}
      />
    </PageBody>
  );
}
