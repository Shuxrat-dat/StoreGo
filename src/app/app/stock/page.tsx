import { CheckCircle2, ClipboardCheck, ClipboardList, Warehouse } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { PurchaseForm } from "@/components/stock/purchase-form";
import { WriteOffForm } from "@/components/stock/writeoff-form";
import { formatTashkent } from "@/components/receipts/refund-math";
import { Badge, Card, EmptyState, PageBody, PageHeader } from "@/components/ui/page";
import { formatMoney } from "@/lib/format";
import { getT } from "@/lib/i18n/server";
import { getStockAlertT } from "@/lib/i18n/stockalert-server";
import { getStocktakeT } from "@/lib/i18n/stocktake-server";
import { writeOffTranslate, type WriteOffKey } from "@/lib/i18n/writeoff-messages";
import { can } from "@/lib/permissions";
import { getSessionUser } from "@/lib/session";
import { getCategories, getUnits } from "@/modules/catalog/service";
import { formatLowStockDigest } from "@/modules/notifications/digest";
import { listLowStock, listStock } from "@/modules/inventory/service";
import { listStocktakes } from "@/modules/inventory/stocktake-service";
import { listWriteOffs } from "@/modules/inventory/writeoff-service";
import { listSupplierDebts } from "@/modules/purchasing/supplier-debt-service";
import { stockAiTranslate } from "@/lib/i18n/stock-ai-messages";
import { supplierTranslate, type SupplierKey } from "@/lib/i18n/supplier-messages";
import { getSuppliers, listPurchases } from "@/modules/purchasing/service";

// "20.000" → "20", "1.500" → "1,5" (количество из API всегда с тремя знаками).
function qtyText(qty: string): string {
  return qty.includes(".") ? qty.replace(/\.?0+$/, "").replace(".", ",") : qty;
}

export default async function StockPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!can(user, "stock.manage")) redirect("/app");
  const { t, unit, locale } = await getT();
  const { t: ta } = await getStockAlertT();
  const { t: ts } = await getStocktakeT();
  const tw = (key: WriteOffKey, vars?: Record<string, string | number>) => writeOffTranslate(locale, key, vars);
  // Создавать товары из прихода могут только те, у кого есть catalog.edit (владелец, администратор).
  const canCreate = can(user, "catalog.edit");
  const [stock, low, suppliers, purchases, units, categories, stocktakes, writeOffs] = await Promise.all([
    listStock(user, {}),
    listLowStock(user),
    getSuppliers(user),
    listPurchases(user),
    canCreate ? getUnits(user) : Promise.resolve(null),
    canCreate ? getCategories(user) : Promise.resolve([]),
    listStocktakes(user),
    listWriteOffs(user),
  ]);
  const openStocktake = stocktakes.items.find((s) => s.status === "DRAFT");
  // Долг поставщикам (H4): ссылка видна только владельцу и администратору.
  const supplierDebts = can(user, "suppliers.pay") ? await listSupplierDebts(user) : null;
  const tsup = (key: SupplierKey, vars?: Record<string, string | number>) => supplierTranslate(locale, key, vars);
  const suffix = t("money.suffix");
  const today = new Intl.DateTimeFormat("ru-RU", { timeZone: "Asia/Tashkent", day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date());
  const digest = formatLowStockDigest({ locale, storeName: user.storeName ?? "", date: today, items: low.items });

  return (
    <PageBody>
      <PageHeader title={t("stock.title")} />

      {supplierDebts && (
        <Link
          href="/app/stock/suppliers"
          className="flex items-center justify-between gap-3 rounded-2xl border border-pos-line bg-white p-4 shadow-pos-card transition hover:border-pos-primary/40"
        >
          <span>
            <span className="block font-semibold">{tsup("link.title")}</span>
            <span className="block text-sm text-pos-muted">{tsup("link.hint")}</span>
          </span>
          {Number(supplierDebts.totalDebt) > 0 && (
            <span className="text-right text-sm font-semibold text-pos-danger">
              {tsup("link.summary", { sum: formatMoney(supplierDebts.totalDebt, suffix) })}
              {supplierDebts.items.some((i) => i.overdue) && <span className="block text-xs">{tsup("link.overdue", { count: supplierDebts.items.filter((i) => i.overdue).length })}</span>}
            </span>
          )}
        </Link>
      )}

      <Link
        href="/app/stock/ai"
        className="flex items-center justify-between gap-3 rounded-2xl border border-pos-line bg-white p-4 shadow-pos-card transition hover:border-pos-primary/40"
      >
        <span>
          <span className="block font-semibold">{stockAiTranslate(locale, "link")}</span>
          <span className="block text-sm text-pos-muted">{stockAiTranslate(locale, "linkHint")}</span>
        </span>
      </Link>

      <Link
        href={openStocktake ? `/app/stock/stocktakes/${openStocktake.id}` : "/app/stock/stocktakes"}
        className="flex items-center justify-between gap-3 rounded-2xl border border-pos-line bg-white p-4 shadow-pos-card transition hover:border-pos-primary/40"
      >
        <span className="flex items-center gap-2">
          <ClipboardCheck className="size-5 text-pos-primary" aria-hidden />
          <span>
            <span className="block font-semibold">{ts("link.title")}</span>
            <span className="block text-sm text-pos-muted">{ts("link.hint")}</span>
          </span>
        </span>
        {openStocktake && <span className="text-sm font-semibold text-pos-primary">{ts("link.open", { number: openStocktake.number })}</span>}
      </Link>

      <Card title={t("stock.purchase.title")}>
        <PurchaseForm
          products={stock.items.map((s) => ({ id: s.productId, name: s.name, unitCode: s.unitCode }))}
          suppliers={suppliers.items.map((s) => ({ id: s.id, name: s.name }))}
          units={units}
          categories={categories}
        />
      </Card>

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Card title={tw("title")}>
          <WriteOffForm products={stock.items.map((s) => ({ id: s.productId, name: s.name, unitCode: s.unitCode, qty: s.qty }))} />
        </Card>
        <Card title={tw("recent.title")}>
          {writeOffs.items.length === 0 ? (
            <EmptyState icon={ClipboardList} title={tw("recent.empty")} />
          ) : (
            <ul className="flex flex-col divide-y divide-pos-line">
              {writeOffs.items.slice(0, 10).map((w) => (
                <li key={w.id} className="flex items-center justify-between gap-3 py-3">
                  <span className="min-w-0">
                    <span className="block truncate font-medium">
                      {w.name} — {qtyText(w.qty)} {unit(w.unitCode)}
                    </span>
                    <span className="block text-sm text-pos-muted">
                      {tw(`reason.${w.reason}`)}
                      {w.note ? ` · ${w.note}` : ""}
                    </span>
                    <span className="block text-xs text-pos-muted">{tw("recent.item", { number: w.number, date: formatTashkent(w.createdAt), who: w.createdBy })}</span>
                  </span>
                  {w.totalCost !== undefined && <span className="shrink-0 font-semibold tabular-nums text-pos-danger">{formatMoney(w.totalCost, suffix)}</span>}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Card title={t("stock.balances")}>
          {stock.items.length === 0 ? (
            <EmptyState icon={Warehouse} title={t("stock.empty")} />
          ) : (
            <ul className="flex flex-col divide-y divide-pos-line">
              {stock.items.map((s) => (
                <li key={s.productId} className="flex items-center justify-between gap-3 py-3">
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="truncate font-medium">{s.name}</span>
                    {s.low && <Badge tone="warning">{ta("lowstock.badge")}</Badge>}
                  </span>
                  <span className="shrink-0 text-right">
                    <span className={`font-semibold tabular-nums ${s.qty.startsWith("-") ? "text-pos-danger" : ""}`}>
                      {qtyText(s.qty)} {unit(s.unitCode)}
                    </span>
                    {"avgCost" in s && s.avgCost !== undefined && (
                      <span className="block text-sm text-pos-muted">
                        {t("stock.avgCost")}: {formatMoney(s.avgCost, suffix)}
                      </span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <div className="flex flex-col gap-6">
          <Card title={ta("lowstock.title")}>
            {digest ? (
              <>
                <p className="mb-3 text-sm text-pos-muted">{ta("lowstock.preview.hint")}</p>
                <pre className="whitespace-pre-wrap rounded-xl border border-pos-line bg-pos-tint p-4 text-sm">{digest.text}</pre>
              </>
            ) : (
              <EmptyState icon={CheckCircle2} title={ta("lowstock.empty")} />
            )}
          </Card>

          <Card title={t("stock.recent")}>
            {purchases.items.length === 0 ? (
              <EmptyState icon={ClipboardList} title={t("stock.recent.empty")} />
            ) : (
              <ul className="flex flex-col divide-y divide-pos-line">
                {purchases.items.map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-3 py-3">
                    <span className="min-w-0">
                      <span className="block font-medium">{t("stock.recent.item", { number: p.number, date: p.date, count: p.itemsCount })}</span>
                      {p.supplierName && <span className="block text-sm text-pos-muted">{p.supplierName}</span>}
                    </span>
                    <span className="shrink-0 font-semibold tabular-nums">{formatMoney(p.total, suffix)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </PageBody>
  );
}
