import { formatMoney } from "@/lib/format";
import type { Locale } from "@/lib/i18n/config";
import { refundTranslate, type RefundKey } from "@/lib/i18n/refund-messages";
import { unitLabel } from "@/lib/i18n/messages";
import { qtyUnitLabel } from "@/lib/receipt-line";
import type { RefundDoc } from "./refund-api";
import { formatTashkent } from "./refund-math";

// Печатная форма документа возврата (80 мм). На экране скрыта; видна только при печати, когда у body стоит data-printing="refund".
// Документ НЕ ФИСКАЛЬНЫЙ: фискальной интеграции нет.
const PRINT_CSS = `
@media screen { #refund-print-area { display: none; } }
@media print {
  @page { margin: 0; }
  body[data-printing="refund"] * { visibility: hidden !important; }
  body[data-printing="refund"] #refund-print-area,
  body[data-printing="refund"] #refund-print-area * { visibility: visible !important; }
  #refund-print-area {
    display: block; position: absolute; left: 0; top: 0; width: 80mm; padding: 3mm 4mm;
    background: #fff; color: #000; font-family: "Courier New", Courier, monospace; font-size: 12px; line-height: 1.3;
  }
}
#refund-print-area .row { display: flex; justify-content: space-between; gap: 8px; }
#refund-print-area .center { text-align: center; }
#refund-print-area .rule { border-top: 1px dashed #000; margin: 4px 0; }
`;

export function RefundPrint({ locale, storeName, saleNumber, doc }: { locale: Locale; storeName: string; saleNumber: number; doc: RefundDoc }) {
  const t = (key: RefundKey, vars?: Record<string, string | number>) => refundTranslate(locale, key, vars);
  const money = (v: string) => formatMoney(v, t("currency"));
  const hasCard = doc.payments.some((p) => p.method === "CARD");
  return (
    <>
      <style>{PRINT_CSS}</style>
      <div id="refund-print-area">
        <div className="center">{storeName}</div>
        <div className="center">
          <strong>{t("print.title")}</strong>
        </div>
        <div className="center">{t("refundDoc", { number: doc.number })}</div>
        <div className="center">{formatTashkent(doc.createdAt)}</div>
        <div className="center">{t("print.sale", { number: saleNumber })}</div>
        <div className="rule" />
        {doc.items.map((i) => (
          <div key={i.saleItemId}>
            <div>{i.name}</div>
            <div className="row">
              <span>
                {i.qty} {qtyUnitLabel(i, (c) => unitLabel(locale, c))} × {money(i.unitPrice)}
              </span>
              <span>{money(i.lineTotal)}</span>
            </div>
          </div>
        ))}
        <div className="rule" />
        <div className="row">
          <strong>{t("print.total")}</strong>
          <strong>{money(doc.total)}</strong>
        </div>
        {doc.payments.map((p) => (
          <div key={p.method} className="row">
            <span>{t(`paid.${p.method}`)}</span>
            <span>{money(p.amount)}</span>
          </div>
        ))}
        {hasCard && <div>{t("print.cardManual")}</div>}
        <div className="rule" />
        <div>{t("refundReason", { reason: doc.reason })}</div>
        <div className="rule" />
        <div className="center">
          <strong>{t("print.notFiscal")}</strong>
        </div>
      </div>
    </>
  );
}
