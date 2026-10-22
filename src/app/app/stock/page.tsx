import { redirect } from "next/navigation";
import { PurchaseForm } from "@/components/stock/purchase-form";
import { formatMoney } from "@/lib/format";
import { getT } from "@/lib/i18n/server";
import { getStockAlertT } from "@/lib/i18n/stockalert-server";
import { can } from "@/lib/permissions";
import { getSessionUser } from "@/lib/session";
import { getCategories, getUnits } from "@/modules/catalog/service";
import { formatLowStockDigest } from "@/modules/notifications/digest";
import { listLowStock, listStock } from "@/modules/inventory/service";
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
  // Создавать товары из прихода могут только те, у кого есть catalog.edit (владелец, администратор).
  const canCreate = can(user, "catalog.edit");
  const [stock, low, suppliers, purchases, units, categories] = await Promise.all([
    listStock(user, {}),
    listLowStock(user),
    getSuppliers(user),
    listPurchases(user),
    canCreate ? getUnits(user) : Promise.resolve(null),
    canCreate ? getCategories(user) : Promise.resolve([]),
  ]);
  const suffix = t("money.suffix");
  const today = new Intl.DateTimeFormat("ru-RU", { timeZone: "Asia/Tashkent", day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date());
  const digest = formatLowStockDigest({ locale, storeName: user.storeName ?? "", date: today, items: low.items });

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-8 px-4 py-6">
      <h1 className="text-2xl font-semibold">{t("stock.title")}</h1>

      <section className="flex flex-col gap-4">
        <h2 className="text-xl font-semibold">{t("stock.purchase.title")}</h2>
        <PurchaseForm
          products={stock.items.map((s) => ({ id: s.productId, name: s.name, unitCode: s.unitCode }))}
          suppliers={suppliers.items.map((s) => ({ id: s.id, name: s.name }))}
          units={units}
          categories={categories}
        />
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-xl font-semibold">{t("stock.balances")}</h2>
        {stock.items.length === 0 ? (
          <p className="text-neutral-500">{t("stock.empty")}</p>
        ) : (
          <ul className="flex flex-col divide-y rounded-lg border">
            {stock.items.map((s) => (
              <li key={s.productId} className="flex items-center justify-between gap-3 px-4 py-3">
                <span className="min-w-0 truncate font-medium">
                  {s.name}
                  {s.low && <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">{ta("lowstock.badge")}</span>}
                </span>
                <span className="shrink-0 text-right">
                  <span className={`font-semibold tabular-nums ${s.qty.startsWith("-") ? "text-red-600" : ""}`}>
                    {qtyText(s.qty)} {unit(s.unitCode)}
                  </span>
                  {"avgCost" in s && s.avgCost !== undefined && (
                    <span className="block text-sm text-neutral-500">
                      {t("stock.avgCost")}: {formatMoney(s.avgCost, suffix)}
                    </span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-xl font-semibold">{ta("lowstock.title")}</h2>
        {digest ? (
          <>
            <p className="text-sm text-neutral-500">{ta("lowstock.preview.hint")}</p>
            <pre className="whitespace-pre-wrap rounded-lg border bg-neutral-50 p-4 text-sm dark:bg-neutral-900">{digest.text}</pre>
          </>
        ) : (
          <p className="text-neutral-500">{ta("lowstock.empty")}</p>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-xl font-semibold">{t("stock.recent")}</h2>
        {purchases.items.length === 0 ? (
          <p className="text-neutral-500">{t("stock.recent.empty")}</p>
        ) : (
          <ul className="flex flex-col divide-y rounded-lg border">
            {purchases.items.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-3 px-4 py-3">
                <span className="min-w-0">
                  <span className="block font-medium">
                    {t("stock.recent.item", { number: p.number, date: p.date, count: p.itemsCount })}
                  </span>
                  {p.supplierName && <span className="block text-sm text-neutral-500">{p.supplierName}</span>}
                </span>
                <span className="shrink-0 font-semibold tabular-nums">{formatMoney(p.total, suffix)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
