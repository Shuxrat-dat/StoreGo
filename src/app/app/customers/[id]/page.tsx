import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { CoinsAdjustForm, CustomerForm } from "@/components/customers/customer-forms";
import { PlanLocked } from "@/components/customers/plan-locked";
import { formatTashkent } from "@/components/receipts/refund-math";
import { Card, PageBody, PageHeader } from "@/components/ui/page";
import { AppError } from "@/lib/errors";
import { formatMoney } from "@/lib/format";
import { customersTranslate } from "@/lib/i18n/customers-messages";
import { unitLabel } from "@/lib/i18n/messages";
import { getLocale } from "@/lib/i18n/server";
import { can } from "@/lib/permissions";
import { hasFeature } from "@/lib/plans";
import { getSessionUser } from "@/lib/session";
import { getCustomerDebt } from "@/modules/customers/debt-service";
import { getCustomer } from "@/modules/customers/service";
import { getPlanOf } from "@/modules/tenants/service";

// Карточка клиента: данные, итоги, любимые товары и история покупок. Владелец и администратор, тариф BUSINESS и выше.
export default async function CustomerPage({ params }: PageProps<"/app/customers/[id]">) {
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

  const { id } = await params;
  let customer;
  try {
    customer = await getCustomer(user, id);
  } catch (e) {
    if (e instanceof AppError && e.code === "NOT_FOUND") notFound();
    // Неверный формат id — тоже «не найдено».
    if (e instanceof Error && e.name === "ZodError") notFound();
    throw e;
  }
  const money = (v: string) => formatMoney(v, t("currency"));
  // Насия (H1): остаток и история долга; погашение — только на кассе (наличные входят в смену).
  const debt = await getCustomerDebt(user, customer.id);

  return (
    <PageBody width="md">
      <Link href="/app/customers" className="inline-flex w-fit items-center gap-1.5 text-sm font-medium text-pos-primary">
        <ArrowLeft className="size-4" aria-hidden />
        {t("card.back")}
      </Link>
      <PageHeader title={customer.name} description={`${customer.phone} · ${t("card.since", { date: formatTashkent(customer.createdAt).split(",")[0] })}`} />

      <section className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border border-pos-line bg-white p-4 shadow-pos-card sm:col-span-2">
          <p className="text-sm text-pos-muted">{t("card.spent")}</p>
          <p className="text-2xl font-bold">{money(customer.spent)}</p>
        </div>
        <div className="rounded-2xl border border-pos-line bg-white p-4 shadow-pos-card">
          <p className="text-sm text-pos-muted">{t("card.count")}</p>
          <p className="text-2xl font-bold">{customer.salesCount}</p>
          {customer.lastPurchaseAt && (
            <p className="mt-1 text-xs text-pos-muted">
              {t("card.last")}: {formatTashkent(customer.lastPurchaseAt)}
            </p>
          )}
        </div>
      </section>

      <Card title={t("card.edit")}>
        <CustomerForm locale={locale} customer={{ id: customer.id, name: customer.name, phone: customer.phone }} />
      </Card>

      <Card title={t("debt.title")}>
        <p className="text-sm text-pos-muted">{t("debt.balance")}</p>
        <p className={`text-2xl font-bold tabular-nums ${Number(debt.balance) > 0 ? "text-pos-danger" : ""}`}>{money(debt.balance)}</p>
        <p className="mb-4 mt-1 text-xs text-pos-muted">{t("debt.payHint")}</p>
        <h3 className="mb-1 text-sm font-semibold text-pos-muted">{t("debt.history")}</h3>
        {debt.items.length === 0 ? (
          <p className="text-sm text-pos-muted">{t("debt.historyEmpty")}</p>
        ) : (
          <>
            <ul className="flex flex-col divide-y divide-pos-line">
              {debt.items.map((d) => (
                <li key={d.id} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
                  <span>
                    <span className="text-sm font-medium">
                      {t(`debt.type.${d.type}` as "debt.type.SALE", { number: d.sale?.number ?? d.refund?.number ?? "" })}
                      {d.method && ` ${t(`debt.method.${d.method}` as "debt.method.CASH")}`}
                    </span>
                    <span className="ml-2 text-xs text-pos-muted">{formatTashkent(d.createdAt)}</span>
                  </span>
                  <span className={`font-semibold tabular-nums ${Number(d.amount) > 0 ? "text-pos-danger" : "text-pos-success"}`}>
                    {Number(d.amount) > 0 ? "+" : "−"}
                    {money(d.amount.replace("-", ""))}
                  </span>
                </li>
              ))}
            </ul>
            {debt.items.length >= 100 && <p className="mt-3 text-xs text-pos-muted">{t("debt.historyLimit", { count: debt.items.length })}</p>}
          </>
        )}
      </Card>

      <Card title={t("coins.title")}>
        <p className="text-sm text-pos-muted">{t("coins.balance")}</p>
        <p className="mb-4 text-2xl font-bold tabular-nums">{formatMoney(String(customer.coins), t("currency"))}</p>
        {user.role === "OWNER" && (
          <div className="mb-4">
            <h3 className="mb-2 text-sm font-semibold text-pos-muted">{t("coins.adjust.title")}</h3>
            <CoinsAdjustForm locale={locale} customerId={customer.id} />
          </div>
        )}
        <h3 className="mb-1 text-sm font-semibold text-pos-muted">{t("coins.history")}</h3>
        {customer.coinHistory.length === 0 ? (
          <p className="text-sm text-pos-muted">{t("coins.historyEmpty")}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-pos-line">
            {customer.coinHistory.map((c, i) => (
              <li key={`${c.createdAt}-${i}`} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
                <span>
                  <span className="text-sm font-medium">{t(`coins.type.${c.type}` as "coins.type.ACCRUAL")}</span>
                  <span className="ml-2 text-xs text-pos-muted">{formatTashkent(c.createdAt)}</span>
                  {c.note && <span className="ml-2 text-xs text-pos-muted">· {c.note}</span>}
                </span>
                <span className={`font-semibold tabular-nums ${c.amount > 0 ? "text-pos-success" : "text-pos-danger"}`}>
                  {c.amount > 0 ? "+" : "−"}
                  {Math.abs(c.amount).toLocaleString("ru-RU")}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title={t("card.favorites")} description={t("card.favoritesHint")}>
        {customer.favorites.length === 0 ? (
          <p className="text-sm text-pos-muted">{t("card.favoritesEmpty")}</p>
        ) : (
          <ol className="flex flex-col divide-y divide-pos-line">
            {customer.favorites.map((f) => (
              <li key={f.productId} className="flex flex-wrap items-baseline justify-between gap-2 py-2.5">
                <span className="font-medium">{f.name}</span>
                <span className="text-sm text-pos-muted">{t("card.favoriteRow", { count: f.salesCount, qty: f.qty.replace(/\.?0+$/, ""), unit: unitLabel(locale, f.unitCode) })}</span>
              </li>
            ))}
          </ol>
        )}
      </Card>

      <Card title={t("card.history")}>
        {customer.sales.length === 0 ? (
          <p className="text-sm text-pos-muted">{t("card.historyEmpty")}</p>
        ) : (
          <>
            <ul className="flex flex-col divide-y divide-pos-line">
              {customer.sales.map((s) => (
                <li key={s.id} className="flex flex-wrap items-baseline justify-between gap-2 py-2.5">
                  <span>
                    <span className="font-medium">{t("card.receipt", { number: s.number })}</span>
                    <span className="ml-2 text-sm text-pos-muted">{formatTashkent(s.createdAt)}</span>
                  </span>
                  <span className="text-right">
                    <span className="font-semibold">{money(s.total)}</span>
                    {Number(s.refunded) > 0 && <span className="ml-2 text-sm text-pos-danger">{t("card.refunded", { sum: money(s.refunded) })}</span>}
                  </span>
                </li>
              ))}
            </ul>
            {customer.salesCount > customer.sales.length && <p className="mt-3 text-xs text-pos-muted">{t("card.historyLimit", { count: customer.sales.length })}</p>}
          </>
        )}
      </Card>
    </PageBody>
  );
}
