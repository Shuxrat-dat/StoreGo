"use client";

import { Printer } from "lucide-react";
import { formatMoney } from "@/lib/format";
import { useT } from "@/lib/i18n/client";
import type { PosProduct } from "@/modules/inventory/service";
import { stockText } from "./cart";
import { ProductThumb } from "./product-thumb";
import type { ReceiptView } from "./sale-api";
import { formatTime } from "./time";

const METHOD_STYLE = {
  cash: "bg-pos-success-soft text-pos-success",
  card: "bg-pos-primary-soft text-pos-primary",
  coins: "bg-pos-warning-soft text-pos-warning",
  debt: "bg-pos-danger-soft text-pos-danger",
  mixed: "bg-pos-tint text-pos-ink",
} as const;

function methodOf(sale: ReceiptView): keyof typeof METHOD_STYLE {
  const methods = new Set(sale.payments.map((p) => p.method));
  if (methods.size > 1) return "mixed";
  return methods.has("CARD") ? "card" : methods.has("COINS") ? "coins" : methods.has("DEBT") ? "debt" : "cash";
}

function RecentSales({ sales, onOpenReceipt }: { sales: ReceiptView[]; onOpenReceipt: (sale: ReceiptView) => void }) {
  const { t } = useT();
  const cur = t("pos.currency");
  return (
    <section className="flex min-w-0 flex-col overflow-hidden rounded-xl border border-pos-line bg-white p-3 shadow-pos-card">
      <h3 className="mb-1 text-sm font-bold">{t("pos.recent.title")}</h3>
      {sales.length === 0 ? (
        <p className="py-6 text-center text-sm text-pos-muted">
          {t("pos.recent.empty")}
        </p>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
        <table className="w-full text-xs">
          <thead className="text-left text-pos-muted">
            <tr>
              <th className="py-1 font-medium">#</th>
              <th className="py-1 font-medium">{t("pos.recent.time")}</th>
              <th className="py-1 text-right font-medium">
                {t("pos.recent.sum")}
              </th>
              <th className="py-1 pl-2 text-right font-medium">
                {t("pos.recent.method")}
              </th>
            </tr>
          </thead>
          <tbody>
            {sales.slice(0, 10).map((s) => {
              const m = methodOf(s);
              return (
                <tr key={s.id} className="cursor-pointer border-t border-pos-line hover:bg-pos-tint" onClick={() => onOpenReceipt(s)}>
                  <td className="font-semibold">
                    <button
                      type="button"
                      aria-label={t("pos.recent.open", { number: s.number })}
                      title={t("pos.recent.open", { number: s.number })}
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenReceipt(s);
                      }}
                      className="flex h-10 items-center gap-1.5"
                    >
                      <Printer className="size-4 text-pos-primary" aria-hidden />№{s.number}
                    </button>
                  </td>
                  <td className="py-[5px] text-pos-muted">
                    {formatTime(s.createdAt)}
                  </td>
                  <td className="py-[5px] text-right font-semibold tabular-nums">
                    {formatMoney(s.total, cur)}
                  </td>
                  <td className="py-[5px] pl-2 text-right">
                    <span
                      className={`inline-block rounded-md px-2 py-0.5 font-semibold ${METHOD_STYLE[m]}`}
                    >
                      {t(
                        m === "cash"
                          ? "pos.pay.cash"
                          : m === "card"
                            ? "pos.pay.card"
                            : m === "coins"
                              ? "pos.pay.coins"
                              : m === "debt"
                                ? "pos.pay.debt"
                                : "pos.pay.mixed",
                      )}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        </div>
      )}
    </section>
  );
}

function ProductDetail({
  product,
  categoryName,
}: {
  product: PosProduct | null;
  categoryName: string | null;
}) {
  const { t, unit } = useT();
  if (!product) {
    return (
      <section className="flex items-center justify-center rounded-xl border border-pos-line bg-white p-3 text-sm text-pos-muted shadow-pos-card">
        {t("pos.detail.empty")}
      </section>
    );
  }
  const unitLabel = unit(product.unitCode);
  const out = !(Number(product.qty) > 0);
  const rows: [string, string][] = [
    [t("pos.detail.category"), categoryName ?? t("pos.detail.noCategory")],
    [t("pos.detail.unit"), unitLabel],
    [t("pos.detail.barcode"), product.barcodes[0] ?? "—"],
  ];
  return (
    <section className="flex min-w-0 gap-3 overflow-hidden rounded-xl border border-pos-line bg-white p-3 shadow-pos-card">
      <ProductThumb
        name={product.name}
        src={product.imageUrl}
        sizes="112px"
        className="size-28 rounded-lg"
        letterClass="text-4xl"
      />
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="truncate text-base font-bold">{product.name}</h3>
            <div className="text-sm font-bold tabular-nums">
              {formatMoney(product.salePrice, t("pos.currency"))}/{unitLabel}
            </div>
          </div>
          <span
            className={`shrink-0 rounded-md px-2 py-0.5 text-xs font-semibold ${
              out
                ? "bg-pos-warning-soft text-pos-warning"
                : "bg-pos-success-soft text-pos-success"
            }`}
          >
            {t("pos.detail.inStock")}: {stockText(product.qty)} {unitLabel}
          </span>
        </div>
        <dl className="mt-3 flex flex-col gap-1.5 text-xs">
          {rows.map(([k, v]) => (
            <div key={k} className="flex justify-between gap-3">
              <dt className="shrink-0 text-pos-muted">{k}</dt>
              <dd className="truncate font-semibold">{v}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}

// Нижняя полоса показывается только если хватает высоты экрана, чтобы не конкурировать с каталогом.
export function BottomStrip({
  product,
  categoryName,
  sales,
  onOpenReceipt,
}: {
  onOpenReceipt: (sale: ReceiptView) => void;
  product: PosProduct | null;
  categoryName: string | null;
  sales: ReceiptView[];
}) {
  return (
    <div className="hidden h-[184px] shrink-0 grid-cols-[1.25fr_1fr] gap-3 [@media(min-height:860px)]:grid">
      <RecentSales sales={sales} onOpenReceipt={onOpenReceipt} />
      <ProductDetail product={product} categoryName={categoryName} />
    </div>
  );
}
