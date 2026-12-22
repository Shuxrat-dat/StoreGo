"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { PRINT_CSS } from "@/components/labels/product-labels";
import {
  DEFAULT_LABEL_SIZE,
  MAX_HEIGHT_MM,
  MIN_HEIGHT_MM,
  parseLabelSize,
  readLabelSizeRaw,
  saveLabelSize,
  subscribeLabelSize,
  type LabelSize,
  type LabelWidth,
} from "@/components/labels/label-layout";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/page";
import { formatMoney } from "@/lib/format";
import type { Locale } from "@/lib/i18n/config";
import { weighedSetupTranslate, type WeighedSetupKey } from "@/lib/i18n/weighed-setup-messages";
import { filterPluItems, type PluItem } from "@/modules/catalog/weighed-plan";

const inputClass = "h-11 min-w-0 rounded-lg border border-input bg-background px-3 text-base";
const DIGIT_EM = 0.58; // средняя ширина цифры жирного Arial в долях размера шрифта

type Row = { kind: "item"; item: PluItem } | { kind: "divider"; name: string };

// Одна этикетка шпаргалки: крупный PLU, название, цена за кг (по желанию — картинка слева) либо этикетка-разделитель категории.
function PluLabelView({ row, size, perKg, image, print }: { row: Row; size: LabelSize; perKg: string; image: boolean; print?: boolean }) {
  const w = Number(size.width);
  const h = size.heightMm;
  const pad = w === 80 ? 3 : 2;
  const box = {
    boxSizing: "border-box" as const,
    width: `${w}mm`,
    height: `${print ? h - 0.4 : h}mm`, // чуть меньше листа: иначе лишняя пустая этикетка после каждой
    padding: `${pad / 2}mm ${pad}mm`,
    overflow: "hidden",
    background: "#fff",
    color: "#000",
    fontFamily: "Arial, Helvetica, sans-serif",
    fontWeight: 700,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    textAlign: "center" as const,
  };
  if (row.kind === "divider") {
    return (
      <div className="storego-label" style={box}>
        <div style={{ border: "0.6mm solid #000", borderRadius: "1.5mm", padding: "1mm 2mm", fontSize: `${Math.min(6, h * 0.16)}mm`, lineHeight: 1.15, fontWeight: 800, wordBreak: "break-word" }}>{row.name}</div>
      </div>
    );
  }
  const { item } = row;
  const showImage = image && item.imageUrl;
  const usable = w - pad * 2 - (showImage ? h * 0.5 : 0);
  const pluMm = Math.min(h * 0.46, usable / (String(item.plu).length * DIGIT_EM));
  const price = `${formatMoney(item.price, "").trim()} ${perKg}`;
  return (
    <div className="storego-label" style={{ ...box, gap: "1.5mm" }}>
      {showImage && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={item.imageUrl!} alt="" style={{ height: `${h * 0.5}mm`, width: `${h * 0.5}mm`, objectFit: "cover", filter: "grayscale(1) contrast(1.2)" }} />
      )}
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "space-between", height: "100%", minWidth: 0, flex: 1 }}>
        <div style={{ fontSize: `${pluMm}mm`, lineHeight: 1, fontWeight: 900 }}>{item.plu}</div>
        <div style={{ fontSize: `${Math.min(3.8, h * 0.11)}mm`, lineHeight: 1.1, width: "100%", overflow: "hidden", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", wordBreak: "break-word" }}>{item.name}</div>
        <div style={{ fontSize: `${Math.min(3.8, h * 0.1)}mm`, lineHeight: 1, whiteSpace: "nowrap" }}>{price}</div>
      </div>
    </div>
  );
}

// Страница «Весовые товары: PLU»: поиск, фильтр, сортировка и печать шпаргалки на принтер этикеток через окно печати браузера.
export function PluLabels({ locale, items }: { locale: Locale; items: PluItem[] }) {
  const t = (key: WeighedSetupKey, vars?: Record<string, string | number>) => weighedSetupTranslate(locale, key, vars);
  const [q, setQ] = useState("");
  const [category, setCategory] = useState("");
  const [sort, setSort] = useState<"plu" | "name">("plu");
  const [group, setGroup] = useState(true);
  const [image, setImage] = useState(false);
  const [job, setJob] = useState(false);
  const savedRaw = useSyncExternalStore(subscribeLabelSize, readLabelSizeRaw, () => null);
  const size: LabelSize = savedRaw === null ? DEFAULT_LABEL_SIZE : parseLabelSize(savedRaw);
  const [heightDraft, setHeightDraft] = useState<string | null>(null);
  const heightText = heightDraft ?? String(size.heightMm);
  const heightOk = Number.isInteger(Number(heightText)) && Number(heightText) >= MIN_HEIGHT_MM && Number(heightText) <= MAX_HEIGHT_MM;
  const printSize: LabelSize = heightOk ? { ...size, heightMm: Number(heightText) } : size;
  const perKg = t("list.perKg");
  const noCategory = t("list.noCategory");

  const categories = useMemo(() => [...new Set(items.map((i) => i.category))].sort((a, b) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b, "ru"))), [items]);
  const shown = useMemo(() => filterPluItems(items, { q, category: category || undefined, sort }), [items, q, category, sort]);
  const rows = useMemo<Row[]>(() => {
    if (!group) return shown.map((item) => ({ kind: "item", item }));
    const out: Row[] = [];
    for (const c of categories) {
      const part = shown.filter((i) => i.category === c);
      if (part.length === 0) continue;
      out.push({ kind: "divider", name: c || noCategory }, ...part.map((item): Row => ({ kind: "item", item })));
    }
    return out;
  }, [shown, group, categories, noCategory]);

  // Область печати появляется только на время печати, затем убирается (тот же приём, что у этикеток товара).
  useEffect(() => {
    if (!job) return;
    const page = document.createElement("style");
    page.textContent = `@page { size: ${printSize.width}mm ${printSize.heightMm}mm; margin: 0; }`;
    document.head.appendChild(page);
    document.documentElement.classList.add("printing-labels");
    const done = () => {
      page.remove();
      document.documentElement.classList.remove("printing-labels");
      setJob(false);
    };
    window.addEventListener("afterprint", done, { once: true });
    window.print();
    return () => window.removeEventListener("afterprint", done);
  }, [job, printSize.width, printSize.heightMm]);

  function changeHeight(value: string) {
    setHeightDraft(value);
    const h = Number(value);
    if (Number.isInteger(h) && h >= MIN_HEIGHT_MM && h <= MAX_HEIGHT_MM) saveLabelSize({ ...size, heightMm: h });
  }

  return (
    <div className="flex flex-col gap-4">
      <style>{PRINT_CSS}</style>
      <p className="text-base text-pos-muted">{t("list.intro")}</p>

      <Card title={t("list.title")}>
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-end gap-3">
            <input className={inputClass + " w-72"} placeholder={t("list.search")} value={q} onChange={(e) => setQ(e.target.value)} aria-label={t("list.search")} />
            <select className={inputClass} value={category} onChange={(e) => setCategory(e.target.value)} aria-label={t("list.allCategories")}>
              <option value="">{t("list.allCategories")}</option>
              {categories.map((c) => (
                <option key={c} value={c}>
                  {c || noCategory}
                </option>
              ))}
            </select>
            <select className={inputClass} value={sort} onChange={(e) => setSort(e.target.value as "plu" | "name")} aria-label={t("list.sort")}>
              <option value="plu">{t("list.sort.plu")}</option>
              <option value="name">{t("list.sort.name")}</option>
            </select>
          </div>

          {items.length === 0 ? (
            <p className="text-pos-muted">{t("list.empty")}</p>
          ) : (
            <ul className="flex flex-col divide-y">
              {shown.map((i) => (
                <li key={i.id} className="flex items-center gap-3 py-1.5 text-base">
                  <span className="w-16 text-2xl font-extrabold tabular-nums">{i.plu}</span>
                  <span className="flex-1">{i.name}</span>
                  <span className="text-sm text-pos-muted">{i.category || noCategory}</span>
                  <span className="w-36 text-right tabular-nums">{formatMoney(i.price, "").trim()} {perKg}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Card>

      <Card title={t("list.print", { n: rows.length })}>
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-1">
              <span className="text-sm">{t("list.width")}</span>
              <div className="flex gap-2" role="group" aria-label={t("list.width")}>
                {(["58", "80"] as LabelWidth[]).map((w) => (
                  <Button key={w} type="button" size="lg" variant={size.width === w ? "default" : "outline"} aria-pressed={size.width === w} onClick={() => saveLabelSize({ ...size, width: w })} className="h-11 min-w-20">
                    {w} mm
                  </Button>
                ))}
              </div>
            </div>
            <label className="flex flex-col gap-1 text-sm">
              {t("list.height")}
              <input className={inputClass + " w-28"} inputMode="numeric" value={heightText} onChange={(e) => changeHeight(e.target.value.replace(/\D/g, ""))} aria-invalid={!heightOk} />
            </label>
          </div>
          {!heightOk && <p className="text-sm text-red-700">{t("list.heightError")}</p>}
          <label className="flex items-center gap-2 text-base">
            <input type="checkbox" checked={group} onChange={(e) => setGroup(e.target.checked)} />
            {t("list.group")}
          </label>
          <label className="flex items-center gap-2 text-base">
            <input type="checkbox" checked={image} onChange={(e) => setImage(e.target.checked)} />
            {t("list.image")}
          </label>

          {rows.length > 0 && (
            <div className="w-fit rounded-md border border-dashed border-pos-line">
              <PluLabelView row={rows.find((r) => r.kind === "item") ?? rows[0]} size={printSize} perKg={perKg} image={image} />
            </div>
          )}
          <p className="text-sm text-pos-muted">{t("list.hint", { w: printSize.width, h: printSize.heightMm })}</p>
          <p className="text-sm text-amber-800">{t("list.notVerified")}</p>
          <Button type="button" size="lg" className="h-11 self-start" disabled={!heightOk || rows.length === 0 || job} onClick={() => setJob(true)}>
            {t("list.print", { n: rows.length })}
          </Button>
        </div>
      </Card>

      {job &&
        createPortal(
          <div id="label-print-area">
            {rows.map((r, i) => (
              <PluLabelView key={i} row={r} size={printSize} perKg={perKg} image={image} print />
            ))}
          </div>,
          document.body,
        )}
    </div>
  );
}
