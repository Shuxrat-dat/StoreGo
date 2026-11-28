import { ArrowLeft, ClipboardCheck } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { formatTashkent } from "@/components/receipts/refund-math";
import { StocktakeCreate } from "@/components/stock/stocktake-create";
import { Badge, Card, EmptyState, PageBody, PageHeader } from "@/components/ui/page";
import { formatMoney } from "@/lib/format";
import { getT } from "@/lib/i18n/server";
import { getStocktakeT } from "@/lib/i18n/stocktake-server";
import { can } from "@/lib/permissions";
import { getSessionUser } from "@/lib/session";
import { listStocktakeCategories, listStocktakes } from "@/modules/inventory/stocktake-service";

const TONE = { DRAFT: "info", POSTED: "success", CANCELLED: "neutral" } as const;

// Ревизии магазина (H2): начать новую (весь магазин или категория) и история. Склад: владелец, администратор, кладовщик.
export default async function StocktakesPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!can(user, "stock.manage")) redirect("/app");
  const { t } = await getStocktakeT();
  const { t: tm } = await getT();
  const [list, categories] = await Promise.all([listStocktakes(user), listStocktakeCategories(user)]);
  const open = list.items.find((s) => s.status === "DRAFT") ?? null;
  const money = (v: string) => formatMoney(v, tm("money.suffix"));

  return (
    <PageBody width="md">
      <Link href="/app/stock" className="inline-flex w-fit items-center gap-1.5 text-sm font-medium text-pos-primary">
        <ArrowLeft className="size-4" aria-hidden />
        {tm("stock.title")}
      </Link>
      <PageHeader title={t("title")} description={t("intro")} />
      <Card title={t("new.title")}>
        <StocktakeCreate categories={categories.items} open={open ? { id: open.id, number: open.number } : null} />
      </Card>
      <Card title={t("list.title")}>
        {list.items.length === 0 ? (
          <EmptyState icon={ClipboardCheck} title={t("list.empty")} />
        ) : (
          <ul className="flex flex-col divide-y divide-pos-line">
            {list.items.map((s) => (
              <li key={s.id}>
                <Link href={`/app/stock/stocktakes/${s.id}`} className="flex flex-col gap-1 py-3 hover:bg-pos-tint sm:flex-row sm:items-center sm:justify-between">
                  <span className="min-w-0">
                    <span className="flex items-center gap-2 font-semibold">
                      {t("list.item", { number: s.number })}
                      <Badge tone={TONE[s.status]}>{t(`status.${s.status}`)}</Badge>
                    </span>
                    <span className="block text-sm text-pos-muted">
                      {s.category ? t("scope.category", { name: s.category.name }) : t("scope.all")} · {formatTashkent(s.createdAt)} · {t("list.lines", { n: s.lines })}
                    </span>
                  </span>
                  {s.status === "POSTED" && s.shortageCost != null && s.surplusCost != null && (
                    <span className="text-sm text-pos-muted sm:text-right">{t("list.costs", { shortage: money(s.shortageCost), surplus: money(s.surplusCost) })}</span>
                  )}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </PageBody>
  );
}
