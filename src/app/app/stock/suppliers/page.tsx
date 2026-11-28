import { ArrowLeft, Truck } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Badge, Card, EmptyState, PageBody, PageHeader } from "@/components/ui/page";
import { formatMoney } from "@/lib/format";
import { getT } from "@/lib/i18n/server";
import { supplierTranslate, type SupplierKey } from "@/lib/i18n/supplier-messages";
import { can } from "@/lib/permissions";
import { getSessionUser } from "@/lib/session";
import { listSupplierDebts } from "@/modules/purchasing/supplier-debt-service";

const dayText = (d: string) => d.split("-").reverse().join(".");

// Долг перед поставщиками (H4): кому и сколько, что к оплате по сроку и что просрочено. Владелец и администратор.
export default async function SuppliersPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!can(user, "suppliers.pay")) redirect("/app/stock");
  const { t: tm, locale } = await getT();
  const t = (key: SupplierKey, vars?: Record<string, string | number>) => supplierTranslate(locale, key, vars);
  const money = (v: string) => formatMoney(v, tm("money.suffix"));
  const list = await listSupplierDebts(user);

  return (
    <PageBody width="md">
      <Link href="/app/stock" className="inline-flex w-fit items-center gap-1.5 text-sm font-medium text-pos-primary">
        <ArrowLeft className="size-4" aria-hidden />
        {t("back")}
      </Link>
      <PageHeader title={t("title")} description={t("intro")} />
      {list.items.length === 0 ? (
        <Card>
          <EmptyState icon={Truck} title={t("empty")} hint={t("emptyHint")} />
        </Card>
      ) : (
        <>
          <div className="rounded-2xl border border-pos-line bg-white p-4 shadow-pos-card">
            <p className="text-sm text-pos-muted">{t("total")}</p>
            <p className="text-2xl font-bold tabular-nums text-pos-danger">{money(list.totalDebt)}</p>
          </div>
          <ul className="flex flex-col gap-3">
            {list.items.map((s) => (
              <li key={s.supplierId}>
                <Link
                  href={`/app/stock/suppliers/${s.supplierId}`}
                  className="flex flex-col gap-1 rounded-2xl border border-pos-line bg-white p-4 shadow-pos-card transition hover:border-pos-primary/40 sm:flex-row sm:items-center sm:justify-between"
                >
                  <span className="min-w-0">
                    <span className="flex items-center gap-2 font-semibold">
                      {s.name}
                      {s.overdue && <Badge tone="danger">{t("overdue")}</Badge>}
                    </span>
                    <span className="block text-sm text-pos-muted">{s.nextDueDate ? t("nextDue", { date: dayText(s.nextDueDate) }) : t("noDue")}</span>
                  </span>
                  <span className="sm:text-right">
                    <span className="block text-lg font-bold tabular-nums">{money(s.balance)}</span>
                    {Number(s.dueNow) > 0 && <span className={`block text-xs ${s.overdue ? "text-pos-danger" : "text-pos-warning"}`}>{t("dueNow", { sum: money(s.dueNow) })}</span>}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </PageBody>
  );
}
