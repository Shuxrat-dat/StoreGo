"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { barRuns } from "@/lib/barcode-svg";
import { formatMoney } from "@/lib/format";
import { useT } from "@/lib/i18n/client";
import { labelTranslate, type LabelKey } from "@/lib/i18n/label-messages";
import type { ProductLabel } from "@/modules/labels/service";
import {
  DEFAULT_LABEL_SIZE,
  MAX_COPIES,
  MAX_HEIGHT_MM,
  MIN_HEIGHT_MM,
  labelLayout,
  parseLabelSize,
  readLabelSizeRaw,
  saveLabelSize,
  subscribeLabelSize,
  type LabelLayout,
  type LabelSize,
  type LabelWidth,
} from "./label-layout";

// Блок «Этикетки» в карточке товара (E4): просмотр, размер (58/80 мм × высота), число копий и печать через окно
// печати браузера. Каждая этикетка — отдельный лист размера этикетки (@page), размер бумаги в драйвере — такой же.

// Печать: на время печати у <html> класс printing-labels, видна только область этикеток (она вынесена прямо в <body>).
export const PRINT_CSS = `
@media screen { #label-print-area { display: none !important; } }
@media print {
  html:not(.printing-labels) #label-print-area { display: none !important; }
  html.printing-labels body > *:not(#label-print-area) { display: none !important; }
  html.printing-labels #label-print-area, html.printing-labels #label-print-area * { visibility: visible !important; }
  html.printing-labels #label-print-area { display: block !important; position: static !important; margin: 0 !important; }
  #label-print-area .storego-label { break-after: page; page-break-after: always; }
  #label-print-area .storego-label:last-child { break-after: auto; page-break-after: auto; }
}`;

// Вид по образцу владельца (04.12.2026): название магазина, товар, крупная цена и «UZS», штрихкод слева, PLU справа.
function LabelView({ label, layout, price, currency, print }: { label: ProductLabel; layout: LabelLayout; price: string; currency: string; print?: boolean }) {
  const bc = layout.barcode;
  const total = bc ? bc.modules.length + bc.quiet * 2 : 0;
  return (
    <div
      className="storego-label"
      style={{
        boxSizing: "border-box",
        width: `${layout.widthMm}mm`,
        // При печати чуть меньше листа: иначе из-за округления лишняя пустая этикетка после каждой.
        height: `${print ? layout.heightMm - 0.4 : layout.heightMm}mm`,
        padding: `${layout.padYMm}mm ${layout.padXMm}mm`,
        overflow: "hidden",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        alignItems: "center",
        background: "#fff",
        color: "#000",
        fontFamily: "Arial, Helvetica, sans-serif",
        fontWeight: 700,
        textAlign: "center",
      }}
    >
      <div style={{ fontSize: `${layout.storeMm}mm`, lineHeight: 1.1, fontWeight: 800, whiteSpace: "nowrap" }}>{label.storeName.toUpperCase()}</div>
      <div
        style={{
          fontSize: `${layout.nameMm}mm`,
          lineHeight: 1.15,
          width: "100%",
          overflow: "hidden",
          display: "-webkit-box",
          WebkitLineClamp: 2,
          WebkitBoxOrient: "vertical",
          wordBreak: "break-word",
        }}
      >
        {label.name.toUpperCase()}
      </div>
      <div style={{ width: "100%", display: "flex", justifyContent: "space-between", alignItems: "baseline", lineHeight: 1, fontWeight: 800, whiteSpace: "nowrap" }}>
        <span style={{ fontSize: `${layout.priceMm}mm` }}>{price}</span>
        <span style={{ fontSize: `${layout.currencyMm}mm` }}>{currency}</span>
      </div>
      <div style={{ width: "100%", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        {bc && label.barcode ? (
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
            <svg
              width={`${total * bc.moduleMm}mm`}
              height={`${bc.heightMm}mm`}
              viewBox={`0 0 ${total} 100`}
              preserveAspectRatio="none"
              shapeRendering="crispEdges"
              role="img"
              aria-label={label.barcode}
            >
              {barRuns(bc.modules).map(([x, w]) => (
                <rect key={x} x={bc.quiet + x} y={0} width={w} height={100} fill="#000" />
              ))}
            </svg>
            <div style={{ fontSize: `${bc.digitsMm}mm`, lineHeight: 1.1, letterSpacing: "0.3mm" }}>{label.barcode}</div>
          </div>
        ) : (
          <div />
        )}
        {label.plu && <div style={{ fontSize: `${layout.numberMm}mm`, lineHeight: 1.1, fontWeight: 400 }}>{label.plu}</div>}
      </div>
    </div>
  );
}

export function ProductLabels({ label }: { label: ProductLabel }) {
  const router = useRouter();
  const { locale, unit } = useT();
  const t = (key: LabelKey, vars?: Record<string, string | number>) => labelTranslate(locale, key, vars);
  // Размер этикетки запоминается в этом браузере (компьютер с принтером этикеток); на сервере — по умолчанию.
  const savedRaw = useSyncExternalStore(subscribeLabelSize, readLabelSizeRaw, () => null);
  const size: LabelSize = savedRaw === null ? DEFAULT_LABEL_SIZE : parseLabelSize(savedRaw);
  // Черновик высоты, пока поле правят (null — показывается сохранённая высота).
  const [heightDraft, setHeightDraft] = useState<string | null>(null);
  const heightText = heightDraft ?? String(size.heightMm);
  const [copiesText, setCopiesText] = useState("1");
  const [job, setJob] = useState<number | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const height = Number(heightText);
  const heightOk = Number.isInteger(height) && height >= MIN_HEIGHT_MM && height <= MAX_HEIGHT_MM;
  const copies = Number(copiesText);
  const copiesOk = Number.isInteger(copies) && copies >= 1 && copies <= MAX_COPIES;
  // Цена без суффикса: валюта печатается отдельно справа; у товара не «штуками» — с единицей («UZS/кг»).
  const price = formatMoney(label.price, "").trim();
  const currency = label.unitCode === "pcs" ? t("currency") : t("currencyPerUnit", { unit: unit(label.unitCode) });
  const layout = labelLayout(heightOk ? { ...size, heightMm: height } : size, label.barcode, { store: label.storeName, price, currency, number: label.plu });

  function chooseWidth(width: LabelWidth) {
    saveLabelSize({ ...size, width });
  }

  function changeHeight(value: string) {
    setHeightDraft(value);
    const h = Number(value);
    if (Number.isInteger(h) && h >= MIN_HEIGHT_MM && h <= MAX_HEIGHT_MM) saveLabelSize({ ...size, heightMm: h });
  }

  // Область печати появляется только на время печати (до 500 этикеток), затем убирается.
  useEffect(() => {
    if (job === null) return;
    const page = document.createElement("style");
    page.textContent = `@page { size: ${layout.widthMm}mm ${layout.heightMm}mm; margin: 0; }`;
    document.head.appendChild(page);
    document.documentElement.classList.add("printing-labels");
    const done = () => {
      page.remove();
      document.documentElement.classList.remove("printing-labels");
      setJob(null);
    };
    window.addEventListener("afterprint", done, { once: true });
    window.print();
    return () => window.removeEventListener("afterprint", done);
  }, [job, layout.widthMm, layout.heightMm]);

  async function createBarcode() {
    setPending(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/products/${label.productId}/label-barcode`, { method: "POST" });
      if (!res.ok) {
        const code = (await res.json().catch(() => null))?.error?.code;
        setError(t(code === "FORBIDDEN" ? "e.forbidden" : "e.generic"));
      } else {
        router.refresh();
      }
    } catch {
      setError(t("e.network"));
    }
    setPending(false);
  }

  return (
    <div className="flex flex-col gap-4">
      <style>{PRINT_CSS}</style>
      <div>
        <h2 className="text-xl font-semibold">{t("title")}</h2>
        <p className="text-sm text-pos-muted">{t("intro")}</p>
      </div>

      {!label.barcode && (
        <div className="flex flex-col gap-2 rounded-md border border-amber-300 bg-amber-50 p-3">
          <p className="text-sm">{t("noBarcode")}</p>
          <Button type="button" variant="outline" size="lg" disabled={pending} onClick={() => void createBarcode()} className="h-11 self-start">
            {pending ? t("creating") : t("createBarcode")}
          </Button>
        </div>
      )}

      <div className="flex flex-col gap-2">
        <span className="text-base font-medium">{t("width")}</span>
        <div className="flex gap-2" role="group" aria-label={t("width")}>
          {(["58", "80"] as const).map((w) => (
            <Button
              key={w}
              type="button"
              size="lg"
              variant={size.width === w ? "default" : "outline"}
              aria-pressed={size.width === w}
              onClick={() => chooseWidth(w)}
              className="h-11 min-w-20"
            >
              {t("width.mm", { w })}
            </Button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="flex flex-col gap-2">
          <Label htmlFor="label-height" className="text-base">{t("height")}</Label>
          <Input id="label-height" inputMode="numeric" value={heightText} onChange={(e) => changeHeight(e.target.value.replace(/\D/g, ""))} aria-invalid={!heightOk} className="h-11 text-base" />
          {!heightOk && <p className="text-sm text-red-700">{t("height.error")}</p>}
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="label-copies" className="text-base">{t("copies")}</Label>
          <Input id="label-copies" inputMode="numeric" value={copiesText} onChange={(e) => setCopiesText(e.target.value.replace(/\D/g, ""))} aria-invalid={!copiesOk} className="h-11 text-base" />
          {!copiesOk && <p className="text-sm text-red-700">{t("copies.error")}</p>}
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <span className="text-sm text-pos-muted">{t("preview")}</span>
        <div className="w-fit rounded-md border border-dashed border-pos-line bg-white">
          <LabelView label={label} layout={layout} price={price} currency={currency} />
        </div>
      </div>

      <p className="text-sm text-pos-muted">{t("driverHint", { w: layout.widthMm, h: layout.heightMm })}</p>
      <p className="text-sm text-amber-800">{t("notVerified")}</p>

      <Button type="button" size="lg" disabled={!heightOk || !copiesOk || job !== null} onClick={() => setJob(copies)} className="h-11 self-start">
        {t("print")}
      </Button>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}

      {job !== null &&
        createPortal(
          <div id="label-print-area">
            {Array.from({ length: job }, (_, i) => (
              <LabelView key={i} label={label} layout={layout} price={price} currency={currency} print />
            ))}
          </div>,
          document.body,
        )}
    </div>
  );
}
