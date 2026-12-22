"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Receipt } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge, Card, EmptyState } from "@/components/ui/page";
import { formatMoney } from "@/lib/format";
import type { Locale } from "@/lib/i18n/config";
import { unitLabel } from "@/lib/i18n/messages";
import { qtyUnitLabel } from "@/lib/receipt-line";
import { refundTranslate, type RefundKey } from "@/lib/i18n/refund-messages";
import { fetchRefundList, type RefundDoc, type RefundList, type SaleView } from "./refund-api";
import { RefundDialog } from "./refund-dialog";
import { formatTashkent, parseQtyMilli } from "./refund-math";
import { RefundPrint } from "./refund-print";

export function ReceiptsScreen({
  locale,
  storeName,
  sales,
  refunded,
  canRefund,
  shiftId,
}: {
  locale: Locale;
  storeName: string;
  sales: SaleView[];
  refunded: Record<string, string>;
  canRefund: boolean;
  shiftId: string | null;
}) {
  const router = useRouter();
  const t = (key: RefundKey, vars?: Record<string, string | number>) => refundTranslate(locale, key, vars);
  const money = (v: string) => formatMoney(v, t("currency"));
  const [openId, setOpenId] = useState<string | null>(null);
  const [list, setList] = useState<RefundList | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [printDoc, setPrintDoc] = useState<RefundDoc | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

  const openSale = sales.find((s) => s.id === openId) ?? null;

  async function load(saleId: string) {
    setList(null);
    setLoadFailed(false);
    const data = await fetchRefundList(saleId);
    if (data) setList(data);
    else setLoadFailed(true);
  }

  function toggle(saleId: string) {
    if (openId === saleId) {
      setOpenId(null);
      return;
    }
    setOpenId(saleId);
    setFlash(null);
    void load(saleId);
  }

  // Печать: помечаем body, браузер печатает только область возврата, затем снимаем пометку.
  useEffect(() => {
    if (!printDoc) return;
    document.body.dataset.printing = "refund";
    const done = () => {
      setPrintDoc(null);
    };
    window.addEventListener("afterprint", done);
    const id = window.setTimeout(() => window.print(), 50);
    return () => {
      window.clearTimeout(id);
      window.removeEventListener("afterprint", done);
      delete document.body.dataset.printing;
    };
  }, [printDoc]);

  const hasLeft = list ? list.items.some((i) => (parseQtyMilli(i.remainingQty) ?? BigInt(0)) > BigInt(0)) : false;

  return (
    <>
      {sales.length === 0 && (
        <Card>
          <EmptyState icon={Receipt} title={t("empty")} />
        </Card>
      )}
      <ul className="flex flex-col gap-3">
        {sales.map((sale) => {
          const isOpen = sale.id === openId;
          return (
            <li key={sale.id} className="rounded-2xl border border-pos-line bg-white shadow-pos-card">
              <button type="button" onClick={() => toggle(sale.id)} aria-expanded={isOpen} className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 p-4 text-left">
                <span className="font-semibold">{t("receipt", { number: sale.number })}</span>
                <span className="text-sm text-neutral-500">{formatTashkent(sale.createdAt)}</span>
                {refunded[sale.id] && <Badge tone="warning">{t("badge.refunded", { amount: money(refunded[sale.id]) })}</Badge>}
                <span className="ml-auto text-lg font-semibold">{money(sale.total)}</span>
              </button>

              {isOpen && (
                <div className="flex flex-col gap-4 border-t p-4">
                  <div>
                    <h3 className="mb-1 text-sm font-medium text-neutral-500">{t("items")}</h3>
                    <ul className="flex flex-col gap-1 text-sm">
                      {sale.items.map((i, idx) => (
                        <li key={idx} className="flex justify-between gap-3">
                          <span>
                            {i.name} · {i.qty} {qtyUnitLabel(i, (c) => unitLabel(locale, c))} × {money(i.unitPrice)}
                          </span>
                          <span>{money(i.lineTotal)}</span>
                        </li>
                      ))}
                    </ul>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {sale.payments.map((p) => (
                        <Badge key={p.method} tone="info">
                          {t(`paid.${p.method}`)}: {money(p.amount)}
                        </Badge>
                      ))}
                    </div>
                  </div>

                  {!list && !loadFailed && <p className="text-sm text-neutral-500">{t("loading")}</p>}
                  {loadFailed && <p role="alert" className="text-sm text-red-600">{t("error.unknown")}</p>}

                  {list && list.refunds.length > 0 && (
                    <div>
                      <h3 className="mb-1 text-sm font-medium text-neutral-500">{t("refunds")}</h3>
                      <ul className="flex flex-col gap-2">
                        {list.refunds.map((r) => (
                          <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-muted/50 p-3 text-sm">
                            <span className="font-medium">{t("refundDoc", { number: r.number })}</span>
                            <span className="text-neutral-500">{formatTashkent(r.createdAt)}</span>
                            <span className="text-neutral-600">{t("refundReason", { reason: r.reason })}</span>
                            <span className="ml-auto font-semibold">{money(r.total)}</span>
                            <Button type="button" size="sm" variant="outline" onClick={() => setPrintDoc(r)}>
                              {t("printButton")}
                            </Button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {list && (
                    <div className="flex flex-col items-start gap-1">
                      {canRefund && shiftId && hasLeft && (
                        <Button type="button" size="lg" onClick={() => setDialogOpen(true)}>
                          {t("refundButton")}
                        </Button>
                      )}
                      {canRefund && !hasLeft && <p className="text-sm text-neutral-500">{t("nothingLeft")}</p>}
                      {canRefund && !shiftId && hasLeft && <p className="text-sm text-neutral-500">{t("noShift")}</p>}
                      {!canRefund && <p className="text-sm text-neutral-500">{t("noRight")}</p>}
                    </div>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {flash && (
        <p role="status" className="mt-4 text-sm text-green-700">
          {flash}
        </p>
      )}

      {dialogOpen && openSale && list && shiftId && (
        <RefundDialog
          locale={locale}
          sale={openSale}
          list={list}
          shiftId={shiftId}
          onClose={() => setDialogOpen(false)}
          onDone={(refund) => {
            setDialogOpen(false);
            setFlash(t("dialog.done", { number: refund.number }));
            void load(openSale.id);
            router.refresh();
          }}
        />
      )}

      {printDoc && openSale && <RefundPrint locale={locale} storeName={storeName} saleNumber={openSale.number} doc={printDoc} />}
    </>
  );
}
