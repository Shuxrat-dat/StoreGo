import Link from "next/link";
import { redirect } from "next/navigation";
import { StaffPanel } from "@/components/staff/staff-panel";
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
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-5 px-4 py-6">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">{t("title")}</h1>
        <Link href="/app" className="text-sm underline underline-offset-4">
          {t("back")}
        </Link>
      </div>
      <p className="text-neutral-600">{t("intro")}</p>
      <StaffPanel
        locale={locale}
        rows={items}
        creatableRoles={isOwner ? ["ADMIN", "CASHIER", "STOREKEEPER"] : ["CASHIER", "STOREKEEPER"]}
        canChangeRole={isOwner}
      />
    </main>
  );
}
