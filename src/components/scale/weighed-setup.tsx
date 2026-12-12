"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/page";
import type { Locale } from "@/lib/i18n/config";
import { weighedSetupTranslate, type WeighedSetupKey } from "@/lib/i18n/weighed-setup-messages";
import { GROUPS, planPlu } from "@/modules/catalog/weighed-plan";
import type { WeighedSetupData } from "@/modules/catalog/weighed-setup";

const inputClass = "h-11 min-w-0 rounded-lg border border-input bg-background px-3 text-base";
const NONE = "";

// Предпросмотр и запись категорий и номеров PLU весовых товаров. Пересчёт — в браузере; запись — только по кнопке.
export function WeighedSetup({ locale, data }: { locale: Locale; data: WeighedSetupData }) {
  const router = useRouter();
  const t = (key: WeighedSetupKey, vars?: Record<string, string | number>) => weighedSetupTranslate(locale, key, vars);
  const catName = useMemo(() => new Map(data.categories.map((c) => [c.id, c.name])), [data.categories]);
  const [options, setOptions] = useState<string[]>(() => [...new Set([...data.categories.map((c) => c.name), ...Object.values(GROUPS)])].sort((a, b) => a.localeCompare(b, "ru")));
  const [choice, setChoice] = useState<Record<string, string>>(() =>
    Object.fromEntries(data.products.map((p) => [p.id, (p.categoryId && catName.get(p.categoryId)) || p.suggested || NONE])),
  );
  const [extra, setExtra] = useState("");
  const [start, setStart] = useState(100);
  const [size, setSize] = useState(100);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const changed = data.products.filter((p) => choice[p.id] && choice[p.id] !== ((p.categoryId && catName.get(p.categoryId)) || ""));
  const undecided = data.products.filter((p) => !choice[p.id]);
  const noCategory = t("cat.none");
  const plan = useMemo(
    () =>
      planPlu(
        data.products.map((p) => ({ id: p.id, name: p.name, plu: p.plu, categoryKey: choice[p.id] || noCategory })),
        { start, size, taken: data.takenPlu },
      ),
    [data, choice, start, size, noCategory],
  );
  const toWrite = plan.filter((r) => r.plu !== null && r.reason !== "KEPT");
  const price = new Map(data.products.map((p) => [p.id, p.price]));

  async function send(kind: "categories" | "plu", rows: unknown[], done: (r: Record<string, number>) => string) {
    setPending(true);
    setMessage(null);
    try {
      const res = await fetch("/api/v1/equipment/scale/setup", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind, rows }) });
      if (res.ok) {
        setMessage({ ok: true, text: done((await res.json()) as Record<string, number>) });
        router.refresh();
      } else {
        const body = (await res.json().catch(() => null)) as { error?: { details?: { reason?: string } } } | null;
        setMessage({ ok: false, text: res.status === 403 ? t("e.forbidden") : body?.error?.details?.reason === "PLU_TAKEN" ? t("e.taken") : t("e.generic") });
      }
    } catch {
      setMessage({ ok: false, text: t("e.generic") });
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="text-base text-pos-muted">{t("intro")}</p>
      {message && <p className={message.ok ? "text-base font-medium text-emerald-800" : "text-base font-medium text-red-700"}>{message.text}</p>}

      <Card title={t("cat.title")}>
        <div className="flex flex-col gap-3">
          <p className="text-sm text-pos-muted">{t("cat.hint")}</p>
          {undecided.length > 0 && <p className="font-medium text-red-700">{t("cat.undecided", { n: undecided.length })}</p>}
          <ul className="flex flex-col gap-2">
            {data.products.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-2">
                <span className={"min-w-48 flex-1 text-base " + (choice[p.id] ? "" : "font-medium text-red-700")}>{p.name}</span>
                <select
                  className={inputClass + " w-72"}
                  value={choice[p.id] ?? NONE}
                  onChange={(e) => setChoice((c) => ({ ...c, [p.id]: e.target.value }))}
                >
                  <option value={NONE}>{noCategory}</option>
                  {options.map((o) => (
                    <option key={o} value={o}>
                      {o}
                    </option>
                  ))}
                </select>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center gap-2">
            <input className={inputClass + " w-72"} placeholder={t("cat.new")} value={extra} onChange={(e) => setExtra(e.target.value)} />
            <Button
              variant="outline"
              size="lg"
              disabled={!extra.trim()}
              onClick={() => {
                const name = extra.trim();
                setOptions((o) => (o.some((x) => x.toLowerCase() === name.toLowerCase()) ? o : [...o, name]));
                setExtra("");
              }}
            >
              {t("cat.add")}
            </Button>
          </div>
          {changed.length === 0 && <p className="text-sm text-pos-muted">{t("cat.nothing")}</p>}
          <Button size="lg" className="h-11 self-start" disabled={pending || changed.length === 0} onClick={() => send("categories", changed.map((p) => ({ productId: p.id, categoryName: choice[p.id] })), (r) => t("done.cat", { updated: r.updated, created: r.created }))}>
            {t("cat.apply", { n: changed.length })}
          </Button>
        </div>
      </Card>

      <Card title={t("plu.title")}>
        <div className="flex flex-col gap-3">
          <p className="text-sm text-pos-muted">{t("plu.hint")}</p>
          <div className="flex flex-wrap gap-3">
            <label className="flex flex-col gap-1 text-sm">
              {t("plu.start")}
              <input className={inputClass + " w-32"} type="number" min={1} max={9999} value={start} onChange={(e) => setStart(Math.max(1, Number(e.target.value) || 1))} />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              {t("plu.size")}
              <input className={inputClass + " w-32"} type="number" min={1} max={9999} value={size} onChange={(e) => setSize(Math.max(1, Number(e.target.value) || 1))} />
            </label>
          </div>
          <table className="w-full text-left text-base">
            <thead>
              <tr className="text-sm text-pos-muted">
                <th className="py-1">{t("plu.product")}</th>
                <th>{t("plu.category")}</th>
                <th>{t("plu.number")}</th>
                <th className="text-right">{t("plu.price")}</th>
              </tr>
            </thead>
            <tbody>
              {[...plan]
                .sort((a, b) => (a.plu ?? 1e9) - (b.plu ?? 1e9))
                .map((r) => (
                  <tr key={r.id} className="border-t">
                    <td className="py-1">{r.name}</td>
                    <td>{r.categoryKey}</td>
                    <td className={r.reason === "NO_ROOM" ? "font-medium text-red-700" : "font-semibold"}>
                      {r.plu ?? t("plu.noRoom")}
                      {r.reason === "KEPT" && <span className="ml-2 text-sm font-normal text-pos-muted">{t("plu.kept")}</span>}
                    </td>
                    <td className="text-right">{Number(price.get(r.id)).toLocaleString("ru-RU")}</td>
                  </tr>
                ))}
            </tbody>
          </table>
          <Button size="lg" className="h-11 self-start" disabled={pending || toWrite.length === 0} onClick={() => send("plu", toWrite.map((r) => ({ productId: r.id, plu: r.plu })), (r) => t("done.plu", { assigned: r.assigned, skipped: r.skipped }))}>
            {t("plu.apply", { n: toWrite.length })}
          </Button>
        </div>
      </Card>
    </div>
  );
}
