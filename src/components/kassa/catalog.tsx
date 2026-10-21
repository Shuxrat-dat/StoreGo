"use client";

import { LayoutGrid, List, Package, Plus, Tag } from "lucide-react";
import { useMemo, useState } from "react";
import { formatMoney } from "@/lib/format";
import { useT } from "@/lib/i18n/client";
import type { MessageKey } from "@/lib/i18n/messages";
import type { PosCategory, PosProduct } from "@/modules/inventory/service";
import { stockText } from "./cart";
import { ProductThumb } from "./product-thumb";

type Filter = "all" | "out";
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
}: {
  products: PosProduct[];
  categories: PosCategory[];
  query: string;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onAdd: (product: PosProduct) => void;
}) {
  const { t, unit } = useT();
  const [category, setCategory] = useState<string>("all");
  const [filter, setFilter] = useState<Filter>("all");
  const [view, setView] = useState<"grid" | "list">("grid");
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
            className={`h-8 rounded-full px-3.5 text-[13px] font-semibold transition-colors ${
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
                onClick={() => setView(v)}
                className={`flex size-8 items-center justify-center rounded-md ${
                  view === v
                    ? "bg-pos-primary text-white"
                    : "text-pos-muted hover:text-pos-ink"
                }`}
              >
                <Icon className="size-4" aria-hidden />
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
                ? "grid grid-cols-[repeat(auto-fill,minmax(176px,1fr))] gap-3"
                : "flex flex-col gap-2"
            }
          >
            {visible.map((p) => {
              const out = !(Number(p.qty) > 0);
              const unitLabel = unit(p.unitCode);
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
                    className={`flex w-full gap-3 p-3 text-left ${view === "grid" ? "flex-col" : "items-center pr-14"}`}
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
                      </span>
                      <span className="mt-1 block truncate text-[13px] text-pos-muted">
                        <span className="font-semibold text-pos-ink">
                          {formatMoney(p.salePrice, cur)}
                        </span>
                        /{unitLabel}
                      </span>
                      <span
                        className={`mt-1 flex items-center gap-1 text-xs font-medium ${view === "grid" ? "pr-9" : ""} ${out ? "text-pos-warning" : "text-pos-muted"}`}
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
                    className={`absolute flex size-8 items-center justify-center rounded-full bg-pos-primary text-white shadow-pos-card hover:brightness-110 ${
                      view === "list"
                        ? "right-3 top-1/2 -translate-y-1/2"
                        : "bottom-2.5 right-2.5"
                    }`}
                  >
                    <Plus className="size-[18px]" aria-hidden />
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
