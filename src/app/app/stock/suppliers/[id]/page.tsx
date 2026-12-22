import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { formatTashkent } from "@/components/receipts/refund-math";
import { SupplierPayForm } from "@/components/stock/supplier-pay-form";
import { Badge, Card, PageBody, PageHeader } from "@/components/ui/page";
import { AppError } from "@/lib/errors";
import { formatMoney } from "@/lib/format";
import { getT } from "@/lib/i18n/server";
import { supplierTranslate, type SupplierKey } from "@/lib/i18n/supplier-messages";
import { can } from "@/lib/permissions";
import { getSessionUser } from "@/lib/session";
import { getSupplierDebt } from "@/modules/purchasing/supplier-debt-service";
import { getCurrentShift } from "@/modules/shifts/service";

const dayText = (d: string) => d.split("-").reverse().join(".");

// Долг одному поставщику (H4): неоплаченные приходы, оплата и история оплат.
export default async function SupplierDebtPage({ params }: PageProps<"/app/stock/suppliers/[id]">) {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!can(user, "suppliers.pay")) redirect("/app/stock");
  const { t: tm, locale } = await getT();
  const t = (key: SupplierKey, vars?: Record<string, string | number>) => supplierTranslate(locale, key, vars);
  const money = (v: string) => formatMoney(v, tm("money.suffix"));
  const { id } = await params;
  let debt;
  try {
    debt = await getSupplierDebt(user, id);
  } catch (e) {
    if (e instanceof AppError && e.code === "NOT_FOUND") notFound();
    if (e instanceof Error && e.name === "ZodError") notFound();
    throw e;
  }
  // Оплата из кассы — только в своей открытой смене.
  const shift = can(user, "shift.manage") ? await getCurrentShift(user) : null;

  return (
    <PageBody width="md">
      <Link href="/app/stock/suppliers" className="inline-flex w-fit items-center gap-1.5 text-sm font-medium text-pos-primary">
        <ArrowLeft className="size-4" aria-hidden />
        {t("title")}
      </Link>
      <PageHeader title={debt.supplier.name} description={debt.supplier.phone ?? undefined} />
      <div className="rounded-2xl border border-pos-line bg-white p-4 shadow-pos-card">
        <p className="text-sm text-pos-muted">{t("balance")}</p>
        <p className={`text-2xl font-bold tabular-nums ${Number(debt.balance) > 0 ? "text-pos-danger" : ""}`}>{money(debt.balance)}</p>
      </div>
      {Number(debt.balance) > 0 && (
        <Card title={t("pay.title")}>
          <SupplierPayForm supplierId={debt.supplier.id} name={debt.supplier.name} balance={debt.balance} shiftId={shift?.id ?? null} />
        </Card>
      )}
      <Card title={t("card.purchases")}>
        {debt.purchases.length === 0 ? (
          <p className="text-sm text-pos-muted">{t("card.purchasesEmpty")}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-pos-line">
            {debt.purchases.map((p) => (
              <li key={p.purchaseId} className="flex flex-wrap items-baseline justify-between gap-2 py-2.5">
                <span>
                  <span className="font-medium">{t("card.purchase", { number: p.number, date: dayText(p.date) })}</span>
                  <span className="ml-2 text-sm text-pos-muted">{p.dueDate ? t("card.due", { date: dayText(p.dueDate) }) : t("noDue")}</span>
                  {p.overdue && (
                    <span className="ml-2">
                      <Badge tone="danger">{t("overdue")}</Badge>
                    </span>
                  )}
                </span>
                <span className="text-sm font-semibold tabular-nums">{t("card.remaining", { sum: money(p.remaining), debt: money(p.debt) })}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card title={t("card.payments")}>
        {debt.payments.length === 0 ? (
          <p className="text-sm text-pos-muted">{t("card.paymentsEmpty")}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-pos-line">
            {debt.payments.map((p) => (
              <li key={p.id} className="flex flex-wrap items-baseline justify-between gap-2 py-2.5">
                <span>
                  <span className="font-medium">{t(`source.${p.source}`)}</span>
                  {p.note && <span className="ml-2 text-sm text-pos-muted">· {p.note}</span>}
                  <span className="block text-xs text-pos-muted">{t("card.paymentBy", { date: formatTashkent(p.createdAt), who: p.createdBy })}</span>
                </span>
                <span className="font-semibold tabular-nums text-pos-success">−{money(p.amount)}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </PageBody>
  );
}
