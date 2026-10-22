import Link from "next/link";
import { redirect } from "next/navigation";
import { LogoutButton } from "@/components/auth/logout-button";
import { getNotifyT } from "@/lib/i18n/notify-server";
import { getRefundT } from "@/lib/i18n/refund-server";
import { getStaffT } from "@/lib/i18n/staff-server";
import { getT } from "@/lib/i18n/server";
import { can } from "@/lib/permissions";
import { getSessionUser } from "@/lib/session";
import type { MessageKey } from "@/lib/i18n/messages";

export default async function AppHomePage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  const { t } = await getT();
  const { t: tn } = await getNotifyT();
  const { t: tr } = await getRefundT();
  const { t: ts } = await getStaffT();

  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-6 px-4 py-8">
      <h1 className="text-2xl font-semibold">{t("home.title")}</h1>
      <dl className="flex flex-col gap-3 text-base">
        <div>
          <dt className="text-sm text-neutral-500">{t("home.name")}</dt>
          <dd>{user.fullName}</dd>
        </div>
        <div>
          <dt className="text-sm text-neutral-500">{t("home.role")}</dt>
          <dd>{t(`role.${user.role}` as MessageKey)}</dd>
        </div>
        <div>
          <dt className="text-sm text-neutral-500">{t("home.store")}</dt>
          <dd>{user.storeName}</dd>
        </div>
      </dl>
      <nav className="flex flex-col gap-2 text-base">
        {can(user, "shift.manage") && (
          <Link href="/app/kassa" className="underline underline-offset-4">
            {t("home.kassa")}
          </Link>
        )}
        {can(user, "stock.manage") && (
          <Link href="/app/stock" className="underline underline-offset-4">
            {t("home.stock")}
          </Link>
        )}
        {can(user, "revenue.view", { shiftOwnerId: user.id }) && (
          <Link href="/app/receipts" className="underline underline-offset-4">
            {tr("nav.receipts")}
          </Link>
        )}
        {user.role === "OWNER" && (
          <Link href="/app/settings/refunds" className="underline underline-offset-4">
            {tr("perm.link")}
          </Link>
        )}
        {can(user, "users.manage", { targetRole: "CASHIER" }) && (
          <Link href="/app/staff" className="underline underline-offset-4">
            {ts("link")}
          </Link>
        )}
        <Link href="/app/products" className="underline underline-offset-4">
          {t("home.products")}
        </Link>
        {can(user, "catalog.edit") && (
          <Link href="/app/catalog" className="underline underline-offset-4">
            {t("home.catalog")}
          </Link>
        )}
        {(can(user, "notifications.manage") || user.role === "STOREKEEPER") && (
          <Link href="/app/settings/notifications" className="underline underline-offset-4">
            {tn("home.link")}
          </Link>
        )}
      </nav>
      <p className="text-sm text-neutral-500">{t("home.placeholder")}</p>
      <LogoutButton />
    </main>
  );
}
