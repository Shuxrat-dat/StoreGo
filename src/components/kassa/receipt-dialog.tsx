"use client";

import { CircleCheck, Printer, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { formatMoney } from "@/lib/format";
import { qtyUnitLabel } from "@/lib/receipt-line";
import { useT } from "@/lib/i18n/client";
import type { MessageKey } from "@/lib/i18n/messages";
import { money, parseSom, stockText } from "./cart";
import type { ReceiptView } from "./sale-api";
import { printReceiptRequest } from "./print-api";
import { installReceiptPrint } from "./print-page-size";
import { loadPrintWidth, savePrintWidth, type PrintWidth } from "./print-width";
import { formatDateTime } from "./time";

export type { PrintWidth };

export function getReceiptPrintDetails(receipt: ReceiptView, change: bigint) {
  const cashPayment = receipt.payments.find((p) => p.method === "CASH");
  const cashAmount = cashPayment ? (parseSom(cashPayment.amount.split(".")[0]) ?? BigInt(0)) : BigInt(0);
  const receivedCash = cashAmount + change;
  const formattedDateTime = formatDateTime(receipt.createdAt);
  return { cashPayment, cashAmount, receivedCash, formattedDateTime };
}

// Чек после проведения продажи. На экране помечен «НЕ ФИСКАЛЬНЫЙ» (фискализации нет); на бумаге — вид как у магазина
// Zaliniya Optom (решение владельца 29.11.2026, DECISIONS.md): название крупно, без «StoreGo» и «НЕ ФИСКАЛЬНЫЙ»,
// товары через пунктир, внизу телефон магазина (contactPhone, «Оборудование → Принтер»).
// copy — повторная печать из списка «Последние чеки»: чек помечен «КОПИЯ ЧЕКА», суммы «Принято» и «Сдача» не показываются
// (они известны только в момент продажи).
export function ReceiptDialog({
  receipt,
  change,
  storeName,
  onClose,
  copy = false,
  directPrint = false,
  contactPhone = null,
}: {
  receipt: ReceiptView;
  change: bigint;
  storeName: string;
  onClose: () => void;
  copy?: boolean;
  // Телефон магазина внизу чека («Murojat uchun: …»); null — строки нет.
  contactPhone?: string | null;
  // Прямая печать на принтер через сервер (PRINTER_MODE в .env). Не вышло — печать через браузер, как раньше.
  directPrint?: boolean;
}) {
  const { t, unit, locale } = useT();
  const [printing, setPrinting] = useState(false);
  const [printNote, setPrintNote] = useState<string>();
  // Окно чека появляется только после продажи (на клиенте), поэтому чтение localStorage при создании безопасно.
  const [printWidth, setPrintWidth] = useState<PrintWidth>(() => loadPrintWidth());
  const cur = t("pos.currency");
  const { cashPayment, receivedCash } = getReceiptPrintDetails(receipt, change);
  const negativeNames = receipt.items
    .filter((i) => receipt.negativeStock?.includes(i.productId))
    .map((i) => i.name)
    .join(", ");

  function choosePrintWidth(width: PrintWidth) {
    setPrintWidth(width);
    savePrintWidth(width);
  }

  async function handlePrint() {
    if (!directPrint) return window.print();
    if (printing) return;
    setPrinting(true);
    setPrintNote(undefined);
    const result = await printReceiptRequest(receipt.id, { width: printWidth, locale, copy, change: change > BigInt(0) ? change.toString() : undefined });
    setPrinting(false);
    if (result.ok) return setPrintNote(t("pos.print.sent"));
    // Принтер не ответил: чек не должен остаться непечатанным, печатаем через браузер.
    setPrintNote(t("pos.print.fallback"));
    window.print();
  }

  // Лист печати ровно по чеку, чтобы принтер не тянул пустую ленту.
  useEffect(() => installReceiptPrint(printWidth), [printWidth]);

  // F10 — быстрая печать чека. Обработчик подписан один раз, поэтому берёт актуальную версию функции из ссылки.
  const printRef = useRef(handlePrint);
  useEffect(() => {
    printRef.current = handlePrint;
  });
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "F10") {
        e.preventDefault();
        void printRef.current();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <div
      className="absolute inset-0 z-10 flex items-center justify-center bg-pos-ink/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={t("pos.receipt.title", { number: receipt.number })}
    >
      <div className="flex max-h-full w-full max-w-[480px] flex-col rounded-2xl bg-white shadow-pos-card">
        <div className="flex items-center gap-3 border-b border-pos-line p-5">
          <CircleCheck className="size-8 shrink-0 text-pos-success" aria-hidden />
          <div className="min-w-0 flex-1">
            <h2 className="text-xl font-bold">{t("pos.receipt.title", { number: receipt.number })}</h2>
            <p className="truncate text-sm text-pos-muted">
              {storeName} · {formatDateTime(receipt.createdAt)}
            </p>
          </div>
          {/* Переключатель ширины ленты (58 мм / 80 мм) */}
          <div className="flex items-center gap-1 rounded-lg border border-pos-line bg-pos-tint p-0.5 text-xs">
            <button
              type="button"
              onClick={() => choosePrintWidth("58")}
              aria-pressed={printWidth === "58"}
              className={`flex h-11 items-center rounded-md px-3 text-sm font-semibold transition-colors ${
                printWidth === "58" ? "bg-white text-pos-ink shadow-sm" : "text-pos-muted hover:text-pos-ink"
              }`}
            >
              {t("pos.receipt.printWidth58")}
            </button>
            <button
              type="button"
              onClick={() => choosePrintWidth("80")}
              aria-pressed={printWidth === "80"}
              className={`flex h-11 items-center rounded-md px-3 text-sm font-semibold transition-colors ${
                printWidth === "80" ? "bg-white text-pos-ink shadow-sm" : "text-pos-muted hover:text-pos-ink"
              }`}
            >
              {t("pos.receipt.printWidth80")}
            </button>
          </div>
        </div>

        <p className="mx-5 mt-4 rounded-lg bg-pos-warning-soft py-1.5 text-center text-xs font-bold tracking-wider text-pos-warning">
          {t("pos.receipt.notFiscal")}
        </p>
        {copy && <p className="mx-5 mt-2 rounded-lg bg-pos-tint py-1.5 text-center text-xs font-bold tracking-wider text-pos-ink">{t("pos.receipt.copy")}</p>}

        <ul className="min-h-0 flex-1 divide-y divide-pos-line overflow-y-auto px-5 py-2 text-sm">
          {receipt.items.map((i, idx) => (
            <li key={`${i.productId}-${idx}`} className="flex items-baseline justify-between gap-3 py-2">
              <span className="min-w-0">
                <span className="block truncate font-medium">{i.name}</span>
                <span className="text-xs text-pos-muted">
                  {stockText(i.qty)} {qtyUnitLabel(i, unit)} × {i.catalogPrice && <s className="mr-1">{formatMoney(i.catalogPrice, cur)}</s>}
                  {formatMoney(i.unitPrice, cur)}
                </span>
              </span>
              <span className="shrink-0 font-semibold tabular-nums">{formatMoney(i.lineTotal, cur)}</span>
            </li>
          ))}
        </ul>

        <dl className="mx-5 flex flex-col gap-1 rounded-xl bg-pos-tint p-3 text-sm">
          <div className="flex items-baseline justify-between">
            <dt className="font-bold">{t("pos.total")}</dt>
            <dd className="text-2xl font-extrabold tabular-nums">{formatMoney(receipt.total, cur)}</dd>
          </div>
          {receipt.payments.map((p) => (
            <div key={p.method} className="flex justify-between">
              <dt className="text-pos-muted">{t(p.method === "CASH" ? "pos.pay.cash" : p.method === "COINS" ? "pos.pay.coins" : p.method === "DEBT" ? "pos.pay.debt" : "pos.pay.card")}</dt>
              <dd className="font-semibold tabular-nums">{formatMoney(p.amount, cur)}</dd>
            </div>
          ))}
          {cashPayment && !copy && (
            <div className="flex justify-between">
              <dt className="text-pos-muted">{t("pos.received")}</dt>
              <dd className="font-semibold tabular-nums">
                {money(receivedCash)} {cur}
              </dd>
            </div>
          )}
          {change > BigInt(0) && (
            <div className="flex justify-between">
              <dt className="text-pos-muted">{t("pos.change")}</dt>
              <dd className="font-bold tabular-nums text-pos-success">
                {money(change)} {cur}
              </dd>
            </div>
          )}
          {receipt.customer && (
            <div className="flex justify-between border-t border-pos-line pt-1">
              <dt className="text-pos-muted">{t("pos.receipt.customer")}</dt>
              <dd className="font-semibold">{receipt.customer.name}</dd>
            </div>
          )}
          {receipt.loyalty && receipt.loyalty.accrued > 0 && (
            <div className="flex justify-between">
              <dt className="text-pos-muted">{t("pos.receipt.earned")}</dt>
              <dd className="font-semibold tabular-nums text-pos-success">+{money(BigInt(receipt.loyalty.accrued))}</dd>
            </div>
          )}
          {receipt.loyalty && receipt.loyalty.welcome > 0 && (
            <div className="flex justify-between">
              <dt className="text-pos-muted">{t("pos.receipt.welcome")}</dt>
              <dd className="font-semibold tabular-nums text-pos-success">+{money(BigInt(receipt.loyalty.welcome))}</dd>
            </div>
          )}
          {receipt.loyalty && (
            <div className="flex justify-between">
              <dt className="text-pos-muted">{t("pos.receipt.coinsBalance")}</dt>
              <dd className="font-semibold tabular-nums">{money(BigInt(receipt.loyalty.balance))}</dd>
            </div>
          )}
          {receipt.debt && (
            <div className="flex justify-between">
              <dt className="text-pos-muted">{t("pos.receipt.debtBalance")}</dt>
              <dd className="font-semibold tabular-nums text-pos-danger">{money(BigInt(receipt.debt.balance.split(".")[0]))}</dd>
            </div>
          )}
        </dl>

        {negativeNames && (
          <p className="mx-5 mt-3 flex items-start gap-2 rounded-lg bg-pos-warning-soft p-2.5 text-xs font-medium text-pos-warning">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            {t("pos.receipt.negative" as MessageKey, { names: negativeNames })}
          </p>
        )}

        {printNote && (
          <p role="status" className="mx-5 mt-3 rounded-lg bg-pos-tint px-3 py-2 text-center text-sm font-medium">
            {printNote}
          </p>
        )}

        <div className="flex gap-3 p-5">
          <button
            type="button"
            disabled={printing}
            onClick={() => void handlePrint()}
            title={`${t("pos.receipt.print")} (F10)`}
            className="flex h-12 flex-1 items-center justify-center gap-2 rounded-xl border border-pos-line bg-white text-base font-bold text-pos-ink shadow-sm transition-colors hover:bg-pos-tint active:scale-[0.98] disabled:opacity-60"
          >
            <Printer className="size-5 text-pos-primary" aria-hidden />
            <span>{printing ? t("pos.print.busy") : t("pos.receipt.print")}</span>
          </button>
          <button
            type="button"
            autoFocus
            onClick={onClose}
            className="flex h-12 flex-1 items-center justify-center rounded-xl bg-pos-primary text-base font-bold text-white shadow-sm transition-colors hover:brightness-110 active:scale-[0.98]"
          >
            {copy ? t("pos.receipt.close") : t("pos.receipt.new")}
          </button>
        </div>
      </div>

      {/* Выделенная область для печати чека (активируется при @media print). Выносится прямо в <body>:
          иначе left: 0 считается от колонки кассы справа от бокового меню, и чек уходит за правый край ленты. */}
      {createPortal(
      <div id="receipt-print-area" className={printWidth === "58" ? "print-w-58" : "print-w-80"}>
        <div style={{ textAlign: "center", marginBottom: "6px" }}>
          <div style={{ fontSize: "1.7em", fontWeight: "bold", lineHeight: 1.15, wordBreak: "break-word" }}>{storeName}</div>
          {copy && (
            <div style={{ fontSize: "0.9em", marginTop: "2px", fontWeight: "bold" }}>
              *** {t("pos.receipt.copy")} ***
            </div>
          )}
          <div style={{ fontSize: "1em", marginTop: "2px" }}>
            {t("pos.receipt.title", { number: receipt.number })} - {formatDateTime(receipt.createdAt)}
          </div>
        </div>

        <div style={{ borderTop: "1px dashed #000", margin: "6px 0" }} />

        <div style={{ display: "flex", flexDirection: "column" }}>
          {receipt.items.map((i, idx) => (
            <div
              key={`${i.productId}-${idx}`}
              style={{ fontSize: "1em", ...(idx > 0 ? { borderTop: "1px dashed #000", marginTop: "4px", paddingTop: "4px" } : {}) }}
            >
              <div style={{ wordBreak: "break-word" }}>{i.name}</div>
              <div style={{ display: "flex", justifyContent: "space-between", gap: "4px" }}>
                <span>
                  {stockText(i.qty)} {qtyUnitLabel(i, unit)} × {i.catalogPrice && <s style={{ marginRight: "4px" }}>{formatMoney(i.catalogPrice, cur)}</s>}
                  {formatMoney(i.unitPrice, cur)}
                </span>
                {/* Сумма строки — только когда отличается от цены: при 1 шт. она повторяла бы цену строкой ниже. */}
                {formatMoney(i.lineTotal, cur) !== formatMoney(i.unitPrice, cur) && (
                  <span style={{ fontWeight: "bold", whiteSpace: "nowrap" }}>{formatMoney(i.lineTotal, cur)}</span>
                )}
              </div>
            </div>
          ))}
        </div>

        <div style={{ borderTop: "1px dashed #000", margin: "6px 0" }} />

        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            fontSize: "1.2em",
            fontWeight: "bold",
            margin: "4px 0",
          }}
        >
          <span>{t("pos.total").toUpperCase()}:</span>
          <span>{formatMoney(receipt.total, cur)}</span>
        </div>

        <div style={{ fontSize: "1em", display: "flex", flexDirection: "column", gap: "2px" }}>
          {receipt.payments.map((p) => (
            <div key={p.method} style={{ display: "flex", justifyContent: "space-between" }}>
              <span>{t(p.method === "CASH" ? "pos.pay.cash" : p.method === "COINS" ? "pos.pay.coins" : p.method === "DEBT" ? "pos.pay.debt" : "pos.pay.card")}:</span>
              <span>{formatMoney(p.amount, cur)}</span>
            </div>
          ))}
          {cashPayment && !copy && (
            <div style={{ display: "flex", justifyContent: "space-between" }}>
              <span>{t("pos.received")}:</span>
              <span>
                {money(receivedCash)} {cur}
              </span>
            </div>
          )}
          {change > BigInt(0) && (
            <div style={{ display: "flex", justifyContent: "space-between", fontWeight: "bold" }}>
              <span>{t("pos.change")}:</span>
              <span>
                {money(change)} {cur}
              </span>
            </div>
          )}
          {receipt.customer && (
            <div style={{ display: "flex", justifyContent: "space-between" }}>
              <span>{t("pos.receipt.customer")}:</span>
              <span>{receipt.customer.name}</span>
            </div>
          )}
          {receipt.loyalty && receipt.loyalty.accrued > 0 && (
            <div style={{ display: "flex", justifyContent: "space-between" }}>
              <span>{t("pos.receipt.earned")}:</span>
              <span>+{money(BigInt(receipt.loyalty.accrued))}</span>
            </div>
          )}
          {receipt.loyalty && receipt.loyalty.welcome > 0 && (
            <div style={{ display: "flex", justifyContent: "space-between" }}>
              <span>{t("pos.receipt.welcome")}:</span>
              <span>+{money(BigInt(receipt.loyalty.welcome))}</span>
            </div>
          )}
          {receipt.loyalty && (
            <div style={{ display: "flex", justifyContent: "space-between" }}>
              <span>{t("pos.receipt.coinsBalance")}:</span>
              <span>{money(BigInt(receipt.loyalty.balance))}</span>
            </div>
          )}
          {receipt.debt && (
            <div style={{ display: "flex", justifyContent: "space-between" }}>
              <span>{t("pos.receipt.debtBalance")}:</span>
              <span>{money(BigInt(receipt.debt.balance.split(".")[0]))}</span>
            </div>
          )}
        </div>

        <div style={{ borderTop: "1px dashed #000", margin: "6px 0" }} />

        <div style={{ textAlign: "center", fontSize: "1em", marginTop: "6px" }}>
          <div>{t("pos.receipt.thanks")}</div>
          {contactPhone && (
            <>
              <div>{t("pos.receipt.contact")}</div>
              <div style={{ fontWeight: "bold", fontSize: "1em" }}>{contactPhone}</div>
            </>
          )}
        </div>
      </div>,
      document.body,
      )}
    </div>
  );
}

