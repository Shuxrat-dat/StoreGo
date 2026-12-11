"use client";

import { LayoutGrid, List, Package, Plus, Tag } from "lucide-react";
import { useMemo, useState, useSyncExternalStore } from "react";
import { formatMoney } from "@/lib/format";
import { useT } from "@/lib/i18n/client";
import type { MessageKey } from "@/lib/i18n/messages";
import type { PosCategory, PosProduct } from "@/modules/inventory/service";
import { stockText } from "./cart";
import { ProductThumb } from "./product-thumb";

type Filter = "all" | "out";
// Вид каталога запоминается на этом компьютере; по умолчанию список (на экране 1024×768 влезает вдвое больше товаров).
const VIEW_KEY = "storego.kassaView";

function readSavedView(): "grid" | "list" | null {
  try {
    const v = window.localStorage.getItem(VIEW_KEY);
    return v === "grid" || v === "list" ? v : null;
  } catch {
    return null;
  }
}
function subscribeView(onChange: () => void) {
  window.addEventListener("storage", onChange);
  return () => window.removeEventListener("storage", onChange);
}
const FILTERS: Filter[] = ["all", "out"];

export function matchesQuery(p: PosProduct, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return (
    p.name.toLowerCase().includes(q) ||
    p.barcodes.some((b) => b.toLowerCase().startsWith(q))
  );
}

export function Catalog({
  products,
  categories,
  query,
  selectedId,
  onSelect,
  onAdd,
  boosters = {},
}: {
  products: PosProduct[];
  categories: PosCategory[];
  query: string;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onAdd: (product: PosProduct) => void;
  // Ускорители монет (K2b), действующие сегодня: товар -> множитель в десятых (20 = ×2).
  boosters?: Record<string, number>;
}) {
  const { t, unit } = useT();
  const boostBadge = (id: string) =>
    boosters[id] ? (
      <span className="ml-1.5 inline-block rounded-md bg-pos-warning-soft px-1.5 py-0.5 align-middle text-[11px] font-bold text-pos-warning">
        {t("pos.coins.boost", { n: String(boosters[id] / 10).replace(".", ",") })}
      </span>
    ) : null;
  const [category, setCategory] = useState<string>("all");
  const [filter, setFilter] = useState<Filter>("all");
  // Вид читается из localStorage без эффекта: на сервере и до выбора — список.
  const savedView = useSyncExternalStore(subscribeView, readSavedView, () => null);
  const [chosenView, setChosenView] = useState<"grid" | "list" | null>(null);
  const view: "grid" | "list" = chosenView ?? savedView ?? "list";
  function chooseView(next: "grid" | "list") {
    setChosenView(next);
    try {
      window.localStorage.setItem(VIEW_KEY, next);
    } catch {
      /* выбор действует до перезагрузки */
    }
  }
  const cur = t("pos.currency");

  const visible = useMemo(
    () =>
      products.filter(
        (p) =>
          (category === "all" || p.categoryId === category) &&
          (filter === "all" || !(Number(p.qty) > 0)) &&
          matchesQuery(p, query),
      ),
    [products, category, filter, query],
  );

  const tabs = [{ id: "all", name: t("pos.cat.all") }, ...categories];

  return (
    <section className="flex min-h-0 flex-1 flex-col gap-3">
      {categories.length > 0 && (
        <div className="flex gap-2 overflow-x-auto pb-1" role="tablist">
          {tabs.map(({ id, name }) => {
            const active = id === category;
            const Icon = id === "all" ? LayoutGrid : Tag;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setCategory(id)}
                className={`flex h-[60px] min-w-[104px] max-w-[180px] flex-1 flex-col items-center justify-center gap-1 rounded-xl border px-2 text-xs font-semibold transition-colors ${
                  active
                    ? "border-pos-primary bg-pos-primary text-white shadow-pos-card"
                    : "border-pos-line bg-white text-pos-ink shadow-pos-card hover:border-pos-primary/40"
                }`}
              >
                <Icon className="size-5 shrink-0" aria-hidden />
                <span className="line-clamp-1 text-center text-[12px]">
                  {name}
                </span>
              </button>
            );
          })}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {FILTERS.map((f) => (
          <button
            key={f}
            type="button"
            aria-pressed={f === filter}
            onClick={() => setFilter(f)}
            className={`h-11 rounded-full px-4 text-sm font-semibold transition-colors ${
              f === filter
                ? "bg-pos-primary-soft text-pos-primary ring-1 ring-inset ring-pos-primary/40"
                : "text-pos-muted hover:bg-white hover:text-pos-ink"
            }`}
          >
            {t(`pos.filter.${f}` as MessageKey)}
          </button>
        ))}
        <div className="ml-auto flex rounded-lg border border-pos-line bg-white p-0.5">
          {(["grid", "list"] as const).map((v) => {
            const Icon = v === "grid" ? LayoutGrid : List;
            return (
              <button
                key={v}
                type="button"
                aria-label={t(`pos.view.${v}` as MessageKey)}
                aria-pressed={view === v}
                onClick={() => chooseView(v)}
                className={`flex size-11 items-center justify-center rounded-md ${
                  view === v
                    ? "bg-pos-primary text-white"
                    : "text-pos-muted hover:text-pos-ink"
                }`}
              >
                <Icon className="size-5" aria-hidden />
              </button>
            );
          })}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto pr-1">
        {products.length === 0 ? (
          <p className="py-16 text-center text-sm text-pos-muted">
            {t("pos.noProducts")}
          </p>
        ) : visible.length === 0 ? (
          <p className="py-16 text-center text-sm text-pos-muted">
            {t("pos.noResults")}
          </p>
        ) : (
          <ul
            className={
              view === "grid"
                ? "grid grid-cols-2 gap-2 md:grid-cols-[repeat(auto-fill,minmax(176px,1fr))] md:gap-3"
                : "flex flex-col gap-1.5"
            }
          >
            {visible.map((p) => {
              const out = !(Number(p.qty) > 0);
              const unitLabel = unit(p.unitCode);
              if (view === "list") {
                // Компактная строка: название и остаток слева, цена справа, кнопка «+» под палец.
                return (
                  <li
                    key={p.id}
                    className={`relative rounded-xl border bg-white shadow-pos-card transition-colors ${
                      p.id === selectedId ? "border-pos-primary ring-1 ring-pos-primary" : "border-pos-line"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onSelect(p.id)}
                      className="flex min-h-14 w-full items-center gap-3 py-1.5 pl-3 pr-[68px] text-left"
                    >
                      {p.imageUrl && <ProductThumb name={p.name} src={p.imageUrl} sizes="40px" className="size-10 rounded-lg" />}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold">
                          {p.name}
                          {boostBadge(p.id)}
                        </span>
                        <span className={`flex items-center gap-1 text-xs font-medium ${out ? "text-pos-warning" : "text-pos-muted"}`}>
                          <Package className="size-3.5" aria-hidden />
                          {stockText(p.qty)} {unitLabel}
                        </span>
                      </span>
                      <span className="shrink-0 text-right text-sm">
                        <span className="font-bold tabular-nums">{formatMoney(p.salePrice, cur)}</span>
                        <span className="text-pos-muted">/{unitLabel}</span>
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onAdd(p)}
                      aria-label={`${t("pos.cart.add")}: ${p.name}`}
                      className="absolute right-2 top-1/2 flex size-11 -translate-y-1/2 items-center justify-center rounded-full bg-pos-primary text-white shadow-pos-card hover:brightness-110"
                    >
                      <Plus className="size-5" aria-hidden />
                    </button>
                  </li>
                );
              }
              return (
                <li
                  key={p.id}
                  className={`relative rounded-xl border bg-white shadow-pos-card transition-colors ${
                    p.id === selectedId
                      ? "border-pos-primary ring-1 ring-pos-primary"
                      : "border-pos-line"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelect(p.id)}
                    className={`flex w-full gap-3 p-3 text-left ${view === "grid" ? "flex-col" : "items-center pr-16"}`}
                  >
                    <ProductThumb
                      name={p.name}
                      src={p.imageUrl}
                      sizes={view === "grid" ? "220px" : "40px"}
                      className={
                        view === "grid"
                          ? "aspect-[3/2] w-full rounded-lg"
                          : "size-10 rounded-lg"
                      }
                      letterClass={view === "grid" ? "text-3xl" : "text-base"}
                    />
                    <span className="min-w-0 flex-1">
                      <span
                        className={`block font-semibold leading-tight ${view === "grid" ? "line-clamp-2 min-h-[2.5em] text-sm" : "truncate text-sm"}`}
                      >
                        {p.name}
                        {boostBadge(p.id)}
                      </span>
                      <span className="mt-1 block truncate text-[13px] text-pos-muted">
                        <span className="font-semibold text-pos-ink">
                          {formatMoney(p.salePrice, cur)}
                        </span>
                        /{unitLabel}
                      </span>
                      <span
                        className={`mt-1 flex items-center gap-1 text-xs font-medium ${view === "grid" ? "pr-12" : ""} ${out ? "text-pos-warning" : "text-pos-muted"}`}
                      >
                        <Package className="size-3.5" aria-hidden />
                        {stockText(p.qty)} {unitLabel}
                      </span>
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onAdd(p)}
                    aria-label={`${t("pos.cart.add")}: ${p.name}`}
                    className={`absolute flex size-11 items-center justify-center rounded-full bg-pos-primary text-white shadow-pos-card hover:brightness-110 ${
                      "bottom-2.5 right-2.5"
                    }`}
                  >
                    <Plus className="size-5" aria-hidden />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
