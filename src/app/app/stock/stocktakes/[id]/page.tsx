import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { formatTashkent } from "@/components/receipts/refund-math";
import { StocktakeCount } from "@/components/stock/stocktake-count";
import { Badge, PageBody, PageHeader } from "@/components/ui/page";
import { AppError } from "@/lib/errors";
import { getStocktakeT } from "@/lib/i18n/stocktake-server";
import { can } from "@/lib/permissions";
import { getSessionUser } from "@/lib/session";
import { listStock } from "@/modules/inventory/service";
import { getStocktake } from "@/modules/inventory/stocktake-service";

const TONE = { DRAFT: "info", POSTED: "success", CANCELLED: "neutral" } as const;

// Подсчёт и проведение ревизии (H2).
export default async function StocktakePage({ params }: PageProps<"/app/stock/stocktakes/[id]">) {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!can(user, "stock.manage")) redirect("/app");
  const { t } = await getStocktakeT();
  const { id } = await params;
  let stocktake;
  try {
    stocktake = await getStocktake(user, id);
  } catch (e) {
    if (e instanceof AppError && e.code === "NOT_FOUND") notFound();
    if (e instanceof Error && e.name === "ZodError") notFound();
    throw e;
  }
  const products = stocktake.status === "DRAFT" ? (await listStock(user, {})).items.map((s) => ({ id: s.productId, name: s.name, unitCode: s.unitCode, qty: s.qty })) : [];
  const scope = stocktake.category ? t("scope.category", { name: stocktake.category.name }) : t("scope.all");
  const when = stocktake.closedAt
    ? t("count.closed", { status: t(`status.${stocktake.status}`), date: formatTashkent(stocktake.closedAt), who: stocktake.closedBy ?? "" })
    : t("count.started", { date: formatTashkent(stocktake.createdAt), who: stocktake.createdBy });

  return (
    <PageBody width="md">
      <Link href="/app/stock/stocktakes" className="inline-flex w-fit items-center gap-1.5 text-sm font-medium text-pos-primary">
        <ArrowLeft className="size-4" aria-hidden />
        {t("back")}
      </Link>
      <PageHeader title={t("count.title", { number: stocktake.number })} description={`${scope} · ${when}`} />
      <div>
        <Badge tone={TONE[stocktake.status]}>{t(`status.${stocktake.status}`)}</Badge>
      </div>
      <StocktakeCount stocktake={stocktake} products={products} canClose={can(user, "stock.stocktakePost")} />
    </PageBody>
  );
}
