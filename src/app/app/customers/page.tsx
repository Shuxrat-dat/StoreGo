import { HandCoins, Users } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { CustomerForm } from "@/components/customers/customer-forms";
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
import { listCustomers } from "@/modules/customers/service";
import { getPlanOf } from "@/modules/tenants/service";

// Клиентская база: список с поиском, добавление клиента. Владелец и администратор, тариф BUSINESS и выше.
export default async function CustomersPage({ searchParams }: PageProps<"/app/customers">) {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!can(user, "customers.edit")) redirect("/app");
  const locale = await getLocale();
  const t = (key: Parameters<typeof customersTranslate>[1], vars?: Record<string, string | number>) => customersTranslate(locale, key, vars);
  const plan = await getPlanOf(user);
  if (!hasFeature(plan, "customers")) {
    return (
      <PageBody width="md">
        <PageHeader title={t("title")} />
        <PlanLocked locale={locale} plan={plan} />
      </PageBody>
    );
  }

  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q : "";
  const page = Math.max(1, Number(typeof sp.page === "string" ? sp.page : 1) || 1);
  const [result, debtors] = await Promise.all([listCustomers(user, { q, page }), listDebtors(user, { limit: 1 })]);
  const pages = Math.max(1, Math.ceil(result.total / result.limit));
  const href = (p: number) => `/app/customers?${new URLSearchParams({ ...(q ? { q } : {}), page: String(p) })}`;

  return (
    <PageBody width="md">
      <PageHeader title={t("title")} description={t("intro")} />
      <Link
        href="/app/customers/debtors"
        className="flex items-center justify-between gap-3 rounded-2xl border border-pos-line bg-white p-4 shadow-pos-card transition hover:border-pos-primary/40"
      >
        <span className="flex items-center gap-2 font-semibold">
          <HandCoins className="size-5 text-pos-danger" aria-hidden />
          {t("debtors.link")}
        </span>
        <span className={`text-sm ${debtors.total > 0 ? "font-semibold text-pos-danger" : "text-pos-muted"}`}>
          {debtors.total > 0 ? t("debtors.summary", { count: debtors.total, sum: formatMoney(debtors.totalDebt, t("currency")) }) : t("debtors.none")}
        </span>
      </Link>
      <Card title={t("add.title")}>
        <CustomerForm locale={locale} />
      </Card>
      <form action="/app/customers" className="flex gap-2">
        <input
          type="search"
          name="q"
          defaultValue={q}
          placeholder={t("search.placeholder")}
          aria-label={t("search.placeholder")}
          className="h-11 min-w-0 flex-1 rounded-xl border border-pos-line bg-white px-3 text-base outline-none focus-visible:border-pos-primary"
        />
        <button type="submit" className={buttonVariants({ size: "lg" })}>
          {t("search.submit")}
        </button>
        {q && (
          <Link href="/app/customers" className={buttonVariants({ size: "lg", variant: "outline" })}>
            {t("search.reset")}
          </Link>
        )}
      </form>
      {result.items.length === 0 ? (
        <Card>
          <EmptyState icon={Users} title={q ? t("list.notFound") : t("list.empty")} hint={q ? undefined : t("list.emptyHint")} />
        </Card>
      ) : (
        <ul className="flex flex-col gap-3">
          {result.items.map((c) => (
            <li key={c.id}>
              <Link
                href={`/app/customers/${c.id}`}
                className="flex flex-col gap-1 rounded-2xl border border-pos-line bg-white p-4 shadow-pos-card transition hover:border-pos-primary/40 sm:flex-row sm:items-center sm:justify-between"
              >
                <span className="min-w-0">
                  <span className="block font-semibold">{c.name}</span>
                  <span className="block text-sm text-pos-muted">{c.phone}</span>
                </span>
                <span className="text-sm text-pos-muted sm:text-right">
                  {Number(c.debt) > 0 && <span className="block font-semibold text-pos-danger">{t("list.debt", { sum: formatMoney(c.debt, t("currency")) })}</span>}
                  {c.coins > 0 && <span className="block font-semibold text-pos-success">{t("list.coins", { n: c.coins.toLocaleString("ru-RU") })}</span>}
                  {c.salesCount > 0 ? (
                    <>
                      <span className="block">
                        {t("list.purchases", { count: c.salesCount })} · {t("list.spent", { sum: formatMoney(c.spent, t("currency")) })}
                      </span>
                      <span className="block">{t("list.last", { date: formatTashkent(c.lastPurchaseAt!) })}</span>
                    </>
                  ) : (
                    t("list.never")
                  )}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {pages > 1 && (
        <nav className="flex items-center justify-between gap-3" aria-label="pagination">
          {page > 1 ? (
            <Link href={href(page - 1)} className={buttonVariants({ variant: "outline" })}>
              {t("list.prev")}
            </Link>
          ) : (
            <span />
          )}
          <span className="text-sm text-pos-muted">{t("list.page", { page, pages })}</span>
          {page < pages ? (
            <Link href={href(page + 1)} className={buttonVariants({ variant: "outline" })}>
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
