import Link from "next/link";
import { redirect } from "next/navigation";
import { RefundPermissions } from "@/components/receipts/refund-permissions";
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
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-5 px-4 py-6">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">{t("perm.title")}</h1>
        <Link href="/app" className="text-sm underline underline-offset-4">
          {t("back")}
        </Link>
      </div>
      <p className="text-neutral-600">{t("perm.intro")}</p>
      <RefundPermissions locale={locale} cashiers={items} />
    </main>
  );
}
