import { redirect } from "next/navigation";
import { PurchaseForm } from "@/components/stock/purchase-form";
import { formatMoney } from "@/lib/format";
import { getT } from "@/lib/i18n/server";
import { can } from "@/lib/permissions";
import { getSessionUser } from "@/lib/session";
import { listStock } from "@/modules/inventory/service";
import { getSuppliers, listPurchases } from "@/modules/purchasing/service";

// "20.000" → "20", "1.500" → "1,5" (количество из API всегда с тремя знаками).
function qtyText(qty: string): string {
  return qty.includes(".") ? qty.replace(/\.?0+$/, "").replace(".", ",") : qty;
}

export default async function StockPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!can(user, "stock.manage")) redirect("/app");
  const { t, unit } = await getT();
  const [stock, suppliers, purchases] = await Promise.all([
    listStock(user, {}),
    getSuppliers(user),
    listPurchases(user),
  ]);
  const suffix = t("money.suffix");

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-8 px-4 py-6">
      <h1 className="text-2xl font-semibold">{t("stock.title")}</h1>

      <section className="flex flex-col gap-4">
        <h2 className="text-xl font-semibold">{t("stock.purchase.title")}</h2>
        <PurchaseForm
          products={stock.items.map((s) => ({ id: s.productId, name: s.name, unitCode: s.unitCode }))}
          suppliers={suppliers.items.map((s) => ({ id: s.id, name: s.name }))}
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
                <span className="min-w-0 truncate font-medium">{s.name}</span>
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
