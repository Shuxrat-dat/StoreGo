import { TrendingUp } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ProfitSetting } from "@/components/reports/profit-setting";
import { buttonVariants } from "@/components/ui/button";
import { Badge, Card, EmptyState, PageBody, PageHeader } from "@/components/ui/page";
import { formatMoney } from "@/lib/format";
import { unitLabel } from "@/lib/i18n/messages";
import { getReportsT } from "@/lib/i18n/reports-server";
import { can } from "@/lib/permissions";
import { getSessionUser } from "@/lib/session";
import { REPORT_SORTS, type ReportSort } from "@/modules/reports/schema";
import { getOverview, getProducts, getProfitSettings, resolveRange } from "@/modules/reports/service";

const fieldCls = "h-11 w-full rounded-xl border border-pos-line bg-white px-3 text-base outline-none focus-visible:border-pos-primary";
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");
const DAY_MS = 24 * 60 * 60 * 1000;
const minusDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) - n * DAY_MS).toISOString().slice(0, 10);

// Отчёты: выручка, себестоимость и прибыль за период, по дням и по товарам. Владелец и администратор (revenue.view);
// себестоимость и прибыль — владелец, а администратор только если владелец включил (D19, D80). Сервер проверяет это сам.
export default async function ReportsPage({ searchParams }: PageProps<"/app/reports">) {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!can(user, "revenue.view")) redirect("/app");
  const { t, locale } = await getReportsT();
  const sp = await searchParams;
  const today = resolveRange({}).to;
  const sortParam = one(sp.sort);
  const sort: ReportSort = (REPORT_SORTS as readonly string[]).includes(sortParam) ? (sortParam as ReportSort) : "revenue";
  const query = Object.fromEntries(Object.entries({ from: one(sp.from), to: one(sp.to) }).filter(([, v]) => v !== ""));

  const overview = await getOverview(user, query).catch(() => null);
  const products = overview ? await getProducts(user, { ...query, sort }).catch(() => null) : null;
  const profitEnabled = user.role === "OWNER" ? (await getProfitSettings(user)).adminProfitEnabled : false;

  const money = (v: string) => formatMoney(v, t("currency"));
  const href = (from: string, to: string, s?: ReportSort) => `/app/reports?${new URLSearchParams({ from, to, ...(s ? { sort: s } : {}) })}`;
  const range = overview?.range;
  const sortLinks = REPORT_SORTS.filter((s) => s !== "profit" || overview?.canSeeProfit);

  return (
    <PageBody width="md">
      <PageHeader title={t("title")} description={t("intro")} />

      <div className="flex flex-wrap gap-2">
        <Link href={href(today, today)} className={buttonVariants({ variant: "outline", size: "lg" })}>
          {t("period.today")}
        </Link>
        <Link href={href(minusDays(today, 6), today)} className={buttonVariants({ variant: "outline", size: "lg" })}>
          {t("period.7")}
        </Link>
        <Link href={href(minusDays(today, 29), today)} className={buttonVariants({ variant: "outline", size: "lg" })}>
          {t("period.30")}
        </Link>
      </div>
      <form action="/app/reports" className="grid gap-3 rounded-2xl border border-pos-line bg-white p-4 shadow-pos-card sm:grid-cols-[1fr_1fr_auto] sm:items-end">
        <label className="flex flex-col gap-1 text-sm font-medium">
          {t("period.from")}
          <input type="date" name="from" defaultValue={range?.from ?? one(sp.from)} className={fieldCls} />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          {t("period.to")}
          <input type="date" name="to" defaultValue={range?.to ?? one(sp.to)} className={fieldCls} />
        </label>
        {sort !== "revenue" && <input type="hidden" name="sort" value={sort} />}
        <button type="submit" className={buttonVariants({ size: "lg" })}>
          {t("period.apply")}
        </button>
      </form>

      {!overview || !range ? (
        <Card>
          <p role="alert" className="text-pos-danger">
            {t("period.error")}
          </p>
        </Card>
      ) : (
        <>
          <p className="text-sm text-pos-muted">{t("period.current", { from: range.from, to: range.to })}</p>
          <div className="grid grid-cols-2 gap-3">
            <Card className="col-span-2 sm:col-span-1">
              <p className="text-sm text-pos-muted">{t("card.revenue")}</p>
              <p className="mt-1 text-2xl font-bold">{money(overview.summary.revenue)}</p>
            </Card>
            {overview.summary.profit !== undefined && (
              <Card className="col-span-2 sm:col-span-1">
                <p className="text-sm text-pos-muted">{t("card.profit")}</p>
                <p className="mt-1 text-2xl font-bold text-pos-success">{money(overview.summary.profit)}</p>
              </Card>
            )}
            {overview.summary.cost !== undefined && (
              <Card>
                <p className="text-sm text-pos-muted">{t("card.cost")}</p>
                <p className="mt-1 text-lg font-semibold">{money(overview.summary.cost)}</p>
              </Card>
            )}
            {overview.summary.losses !== undefined && overview.summary.netProfit !== undefined && (
              <>
                <Card>
                  <p className="text-sm text-pos-muted">{t("card.losses")}</p>
                  <p className={`mt-1 text-lg font-semibold ${Number(overview.summary.losses) > 0 ? "text-pos-danger" : ""}`}>{money(overview.summary.losses)}</p>
                  <p className="mt-1 text-xs text-pos-muted">{t("card.lossesHint")}</p>
                </Card>
                <Card>
                  <p className="text-sm text-pos-muted">{t("card.netProfit")}</p>
                  <p className={`mt-1 text-lg font-semibold ${Number(overview.summary.netProfit) < 0 ? "text-pos-danger" : "text-pos-success"}`}>{money(overview.summary.netProfit)}</p>
                </Card>
              </>
            )}
            <Card>
              <p className="text-sm text-pos-muted">{t("card.sales")}</p>
              <p className="mt-1 text-lg font-semibold">{overview.summary.salesCount}</p>
            </Card>
            {overview.summary.refundsCount > 0 && (
              <Card>
                <p className="text-sm text-pos-muted">{t("card.refunds")}</p>
                <p className="mt-1 text-lg font-semibold">
                  {overview.summary.refundsCount} · {t("card.refundsSum", { amount: money(overview.summary.refundsTotal) })}
                </p>
              </Card>
            )}
          </div>
          {!overview.canSeeProfit && <p className="text-sm text-pos-muted">{t("hidden")}</p>}
          {overview.canSeeProfit && (overview.summary.unknownCostLines ?? 0) > 0 && (
            <p role="status" className="rounded-xl bg-pos-warning-soft p-3 text-sm text-pos-warning">
              {t("unknown", { count: overview.summary.unknownCostLines ?? 0 })}
            </p>
          )}

          <Card title={t("days.title")}>
            {overview.days.length === 0 ? (
              <EmptyState icon={TrendingUp} title={t("days.empty")} />
            ) : (
              <ul className="flex flex-col divide-y divide-pos-line">
                {overview.days.map((d) => (
                  <li key={d.day} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3 first:pt-0 last:pb-0">
                    <span>
                      <span className="block font-semibold">{d.day}</span>
                      <span className="text-sm text-pos-muted">{t("days.sales", { count: d.salesCount })}</span>
                    </span>
                    <span className="text-right">
                      <span className="block font-semibold">{money(d.revenue)}</span>
                      {d.profit !== undefined && d.cost !== undefined && (
                        <span className="block text-sm text-pos-muted">
                          {t("card.cost")}: {money(d.cost)} · {t("card.profit")}: {money(d.profit)}
                        </span>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card
            title={t("products.title")}
            actions={
              <nav aria-label={t("products.sort")} className="flex flex-wrap gap-1.5">
                {sortLinks.map((s) => (
                  <Link key={s} href={href(range.from, range.to, s)} className={buttonVariants({ variant: s === (products?.sort ?? sort) ? "default" : "outline" })}>
                    {t(`sort.${s}`)}
                  </Link>
                ))}
              </nav>
            }
          >
            {!products || products.items.length === 0 ? (
              <EmptyState icon={TrendingUp} title={t("products.empty")} />
            ) : (
              <ul className="flex flex-col divide-y divide-pos-line">
                {products.items.map((p) => (
                  <li key={p.productId} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3 first:pt-0 last:pb-0">
                    <span className="min-w-0">
                      <span className="block break-words font-semibold">{p.name}</span>
                      <span className="text-sm text-pos-muted">{t("products.qty", { qty: Number(p.qty).toLocaleString("ru-RU", { maximumFractionDigits: 3 }), unit: unitLabel(locale, p.unitCode) })}</span>
                      {p.costUnknown && (
                        <span className="ml-2 align-middle">
                          <Badge tone="warning">{t("products.costUnknown")}</Badge>
                        </span>
                      )}
                    </span>
                    <span className="text-right">
                      <span className="block font-semibold">{money(p.revenue)}</span>
                      {p.profit !== undefined && p.cost !== undefined && (
                        <span className="block text-sm text-pos-muted">
                          {t("card.cost")}: {money(p.cost)} · {t("card.profit")}: {money(p.profit)}
                        </span>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </>
      )}

      {user.role === "OWNER" && <ProfitSetting locale={locale} enabled={profitEnabled} />}
    </PageBody>
  );
}
