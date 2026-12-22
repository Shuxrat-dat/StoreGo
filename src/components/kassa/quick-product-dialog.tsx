"use client";

import { X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { fetchDirectory } from "@/components/catalog/directory-client";
import { MoneyInput } from "@/components/ui/money-input";
import { useT } from "@/lib/i18n/client";
import type { PosProduct } from "@/modules/inventory/service";
import { quickProductError, quickProductPayload, validateQuickProduct, type QuickProductErrors } from "./quick-product";

// Окно «Добавить товар» на кассе: название и цена; штрихкод подставлен из скана (без него создастся внутренний).
// Название берётся из общего справочника, если там есть такой штрихкод. Остаток и закупочная цена не вводятся.
export function QuickProductDialog({
  code,
  initialName,
  onCreated,
  onClose,
}: {
  code: string | null;
  initialName: string;
  onCreated: (product: PosProduct) => void;
  onClose: () => void;
}) {
  const { t } = useT();
  const [name, setName] = useState(initialName);
  const [price, setPrice] = useState("");
  const [errors, setErrors] = useState<QuickProductErrors>({});
  const [failure, setFailure] = useState<string>();
  const [pending, setPending] = useState(false);
  // Название, которое успел ввести человек, справочник не затирает.
  const typed = useRef(initialName.length > 0);
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    nameRef.current?.focus();
    if (!code || initialName) return;
    let alive = true;
    void fetchDirectory(code).then((hit) => {
      if (alive && hit?.item && !typed.current) setName(hit.item.name);
    });
    return () => {
      alive = false;
    };
  }, [code, initialName]);

  async function save() {
    if (pending) return;
    const errs = validateQuickProduct(name, price);
    setErrors(errs);
    if (errs.name || errs.price) return;
    setPending(true);
    setFailure(undefined);
    try {
      const res = await fetch("/api/v1/products/quick", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(quickProductPayload(code, name, price)),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        setFailure(t(quickProductError(res.status, data?.error?.code)));
        setPending(false);
        return;
      }
      onCreated((await res.json()) as PosProduct);
    } catch {
      setFailure(t("pos.quick.err.network"));
      setPending(false);
    }
  }

  const field = "h-12 w-full rounded-xl border border-pos-line bg-white px-3 text-base outline-none focus:border-pos-primary";
  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center bg-pos-ink/50 p-4" role="dialog" aria-modal="true" aria-label={t("pos.quick.title")}>
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
        onKeyDown={(e) => e.key === "Escape" && !pending && onClose()}
        className="flex w-full max-w-[440px] flex-col gap-3 rounded-2xl bg-white p-4 shadow-pos-card"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold">{t("pos.quick.title")}</h2>
          <button type="button" onClick={onClose} disabled={pending} aria-label={t("pos.quick.close")} className="flex size-11 items-center justify-center rounded-lg text-pos-muted hover:bg-pos-tint">
            <X className="size-5" aria-hidden />
          </button>
        </div>
        <p className="font-mono text-sm text-pos-muted">{code ? t("pos.quick.code", { code }) : t("pos.quick.noCode")}</p>
        <label className="flex flex-col gap-1.5 text-sm font-semibold">
          {t("pos.quick.name")}
          <input
            ref={nameRef}
            value={name}
            disabled={pending}
            autoComplete="off"
            aria-invalid={!!errors.name}
            onChange={(e) => {
              typed.current = true;
              setName(e.target.value);
            }}
            className={field}
          />
          {errors.name && <span className="text-xs font-medium text-pos-danger">{t(errors.name)}</span>}
        </label>
        <label className="flex flex-col gap-1.5 text-sm font-semibold">
          {t("pos.quick.price")}
          <MoneyInput bare value={price} disabled={pending} aria-invalid={!!errors.price} onValueChange={setPrice} className={field} />
          {errors.price && <span className="text-xs font-medium text-pos-danger">{t(errors.price)}</span>}
        </label>
        {failure && (
          <p role="alert" className="text-sm font-semibold text-pos-danger">
            {failure}
          </p>
        )}
        <div className="flex gap-2">
          <button type="submit" disabled={pending} className="h-12 flex-1 rounded-xl bg-pos-primary text-base font-bold text-white disabled:opacity-60">
            {t("pos.quick.save")}
          </button>
          <button type="button" onClick={onClose} disabled={pending} className="h-12 rounded-xl border border-pos-line px-4 text-base font-semibold hover:bg-pos-tint">
            {t("pos.quick.cancel")}
          </button>
        </div>
        <p className="text-xs text-pos-muted">{t("pos.quick.hint")}</p>
      </form>
    </div>
  );
}
