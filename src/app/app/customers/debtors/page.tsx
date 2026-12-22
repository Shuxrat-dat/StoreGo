import { ArrowLeft, HandCoins } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { PlanLocked } from "@/components/customers/plan-locked";
import { formatTashkent } from "@/components/receipts/refund-math";
import { buttonVariants } from "@/components/ui/button";
import { Card, EmptyState, PageBody, PageHeader } from "@/components/ui/page";
import { formatMoney } from "@/lib/format";
import { customersTranslate } from "@/lib/i18n/customers-messages";
import { getLocale } from "@/lib/i18n/server";
import { can } from "@/lib/permissions";
import { hasFeature } from "@/lib/plans";
import { getSessionUser } from "@/lib/session";
import { listDebtors } from "@/modules/customers/debt-service";
import { getPlanOf } from "@/modules/tenants/service";

// Должники (насия, H1): клиенты с долгом, крупный сверху, и общий долг магазина. Владелец и администратор, тариф BUSINESS и выше.
// Погашение здесь не принимается: только на кассе, чтобы наличные вошли в смену (D91).
export default async function DebtorsPage({ searchParams }: PageProps<"/app/customers/debtors">) {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!can(user, "customers.edit")) redirect("/app");
  const locale = await getLocale();
  const t = (key: Parameters<typeof customersTranslate>[1], vars?: Record<string, string | number>) => customersTranslate(locale, key, vars);
  const plan = await getPlanOf(user);
  if (!hasFeature(plan, "customers")) {
    return (
      <PageBody width="md">
        <PageHeader title={t("debtors.title")} />
        <PlanLocked locale={locale} plan={plan} />
      </PageBody>
    );
  }

  const sp = await searchParams;
  const page = Math.max(1, Number(typeof sp.page === "string" ? sp.page : 1) || 1);
  const result = await listDebtors(user, { page });
  const pages = Math.max(1, Math.ceil(result.total / result.limit));
  const money = (v: string) => formatMoney(v, t("currency"));

  return (
    <PageBody width="md">
      <Link href="/app/customers" className="inline-flex w-fit items-center gap-1.5 text-sm font-medium text-pos-primary">
        <ArrowLeft className="size-4" aria-hidden />
        {t("debtors.back")}
      </Link>
      <PageHeader title={t("debtors.title")} description={t("debtors.intro")} />
      {result.total === 0 ? (
        <Card>
          <EmptyState icon={HandCoins} title={t("debtors.empty")} hint={t("debtors.emptyHint")} />
        </Card>
      ) : (
        <>
          <div className="rounded-2xl border border-pos-line bg-white p-4 shadow-pos-card">
            <p className="text-sm text-pos-muted">{t("debtors.total")}</p>
            <p className="text-2xl font-bold tabular-nums text-pos-danger">{money(result.totalDebt)}</p>
            <p className="mt-1 text-sm text-pos-muted">{t("debtors.summary", { count: result.total, sum: money(result.totalDebt) })}</p>
          </div>
          <ul className="flex flex-col gap-3">
            {result.items.map((d) => (
              <li key={d.id}>
                <Link
                  href={`/app/customers/${d.id}`}
                  className="flex flex-col gap-1 rounded-2xl border border-pos-line bg-white p-4 shadow-pos-card transition hover:border-pos-primary/40 sm:flex-row sm:items-center sm:justify-between"
                >
                  <span className="min-w-0">
                    <span className="block font-semibold">{d.name}</span>
                    <span className="block text-sm text-pos-muted">{d.phone}</span>
                  </span>
                  <span className="sm:text-right">
                    <span className="block text-lg font-bold tabular-nums text-pos-danger">{money(d.debt)}</span>
                    {d.lastDebtAt && <span className="block text-xs text-pos-muted">{t("debtors.lastDebt", { date: formatTashkent(d.lastDebtAt) })}</span>}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
      {pages > 1 && (
        <nav className="flex items-center justify-between gap-3" aria-label="pagination">
          {page > 1 ? (
            <Link href={`/app/customers/debtors?page=${page - 1}`} className={buttonVariants({ variant: "outline" })}>
              {t("list.prev")}
            </Link>
          ) : (
            <span />
          )}
          <span className="text-sm text-pos-muted">{t("list.page", { page, pages })}</span>
          {page < pages ? (
            <Link href={`/app/customers/debtors?page=${page + 1}`} className={buttonVariants({ variant: "outline" })}>
              {t("list.next")}
            </Link>
          ) : (
            <span />
          )}
        </nav>
      )}
    </PageBody>
  );
}
