"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/page";
import type { Locale } from "@/lib/i18n/config";
import { scaleTranslate, type ScaleKey } from "@/lib/i18n/scale-messages";
import { learnProfile, parseWeighted, type LearnSample, type WeightedProfile } from "@/lib/weighted-barcode";

const inputClass = "h-12 w-full min-w-0 rounded-lg border border-input bg-background px-3 text-base";
const MAX_SAMPLES = 6;

type Message = { kind: "ok" | "error"; text: string };
const empty = (): LearnSample => ({ code: "", value: "" });

// Настройка формата весовой этикетки по образцам (T23, E3). Подбор идёт здесь, в браузере; сохраняет сервер и только после того,
// как профиль разобрал все образцы так же, как на этикетках.
export function ScaleSetup({ locale, initial }: { locale: Locale; initial: WeightedProfile | null }) {
  const router = useRouter();
  const t = (key: ScaleKey, vars?: Record<string, string | number>) => scaleTranslate(locale, key, vars);
  const valueRefs = useRef<(HTMLInputElement | null)[]>([]);
  const [kind, setKind] = useState<"weight" | "price">(initial?.valueKind ?? "weight");
  const [samples, setSamples] = useState<LearnSample[]>([empty(), empty(), empty()]);
  const [candidates, setCandidates] = useState<WeightedProfile[]>([]);
  const [index, setIndex] = useState(0);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);

  const filled = samples.filter((s) => s.code.trim() && s.value.trim()).map((s) => ({ code: s.code.trim(), value: s.value.trim() }));
  const candidate = candidates[index];

  function update(i: number, patch: Partial<LearnSample>) {
    setSamples((cur) => cur.map((s, k) => (k === i ? { ...s, ...patch } : s)));
    setCandidates([]);
    setMessage(null);
  }

  function learn() {
    const result = learnProfile(filled, kind);
    if (!result.ok) {
      setCandidates([]);
      setMessage({ kind: "error", text: t(`e.${result.reason}`) });
      return;
    }
    setCandidates(result.candidates);
    setIndex(0);
    setMessage(null);
  }

  async function call(method: "PUT" | "DELETE", body?: unknown) {
    setPending(true);
    try {
      const res = await fetch("/api/v1/equipment/scale", { method, headers: body ? { "content-type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
      if (res.ok) return true;
      const data = (await res.json().catch(() => null)) as { error?: { code?: string; details?: { reason?: string } } } | null;
      const text = res.status === 403 ? t("e.forbidden") : data?.error?.details?.reason === "SCALE_SAMPLE_MISMATCH" ? t("e.mismatch") : t("e.generic");
      setMessage({ kind: "error", text });
    } catch {
      setMessage({ kind: "error", text: t("e.network") });
    } finally {
      setPending(false);
    }
    return false;
  }

  async function save() {
    if (!candidate || !(await call("PUT", { profile: candidate, samples: filled }))) return;
    setMessage({ kind: "ok", text: t("saved") });
    router.refresh();
  }

  async function remove() {
    if (!window.confirm(t("removeConfirm")) || !(await call("DELETE"))) return;
    setCandidates([]);
    setMessage({ kind: "ok", text: t("removed") });
    router.refresh();
  }

  const describe = (p: WeightedProfile) =>
    t("layout", {
      prefix: p.prefix,
      plu: `${p.pluStart + 1}–${p.pluStart + p.pluLength}`,
      value: `${p.valueStart + 1}–${p.valueStart + p.valueLength}`,
      divisor: p.divisor,
      check: t(p.checkDigit ? "check.yes" : "check.no"),
    });

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-pos-muted">{t("intro")}</p>
      <p className="rounded-xl bg-pos-warning-soft px-4 py-3 text-sm text-pos-warning">{t("notVerified")}</p>

      <Card title={t("current")}>
        {initial ? <p className="text-sm">{describe(initial)}</p> : <p className="text-sm text-pos-muted">{t("none")}</p>}
        {initial && (
          <div className="mt-3">
            <Button type="button" size="lg" variant="outline" disabled={pending} onClick={remove}>
              {t("remove")}
            </Button>
          </div>
        )}
      </Card>

      <Card title={t("kind")}>
        <div className="flex flex-wrap gap-2" role="group" aria-label={t("kind")}>
          {(["weight", "price"] as const).map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={kind === k}
              onClick={() => {
                setKind(k);
                setCandidates([]);
              }}
              className={`h-12 rounded-xl border px-4 text-base font-semibold ${kind === k ? "border-primary bg-primary text-primary-foreground" : "border-input bg-background"}`}
            >
              {t(`kind.${k}`)}
            </button>
          ))}
        </div>
      </Card>

      {samples.map((s, i) => (
        <Card key={i} title={t("sample", { n: i + 1 })}>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-sm">
              {t("code")}
              <input
                value={s.code}
                inputMode="numeric"
                autoComplete="off"
                maxLength={14}
                placeholder={t("code.hint")}
                onChange={(e) => update(i, { code: e.target.value.replace(/\D/g, "") })}
                onKeyDown={(e) => {
                  // Сканер заканчивает код клавишей Enter: переходим к вводу значения.
                  if (e.key === "Enter") {
                    e.preventDefault();
                    valueRefs.current[i]?.focus();
                  }
                }}
                className={`${inputClass} font-mono`}
              />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              {t(`value.${kind}`)}
              <input
                ref={(el) => {
                  valueRefs.current[i] = el;
                }}
                value={s.value}
                inputMode="decimal"
                autoComplete="off"
                maxLength={12}
                onChange={(e) => update(i, { value: e.target.value })}
                className={inputClass}
              />
            </label>
          </div>
        </Card>
      ))}

      <div className="flex flex-wrap gap-2">
        {samples.length < MAX_SAMPLES && (
          <Button type="button" size="lg" variant="outline" onClick={() => setSamples((cur) => [...cur, empty()])}>
            {t("add")}
          </Button>
        )}
        <Button type="button" size="lg" disabled={pending} onClick={learn}>
          {t("learn")}
        </Button>
      </div>

      {message && (
        <p role={message.kind === "error" ? "alert" : "status"} className={`text-base font-medium ${message.kind === "error" ? "text-pos-danger" : "text-pos-success"}`}>
          {message.text}
        </p>
      )}

      {candidate && (
        <Card title={t("found")}>
          <p className="text-sm">{describe(candidate)}</p>
          {candidates.length > 1 && <p className="mt-1 text-xs text-pos-muted">{t("variant", { n: index + 1, total: candidates.length })}</p>}
          <h3 className="mt-3 text-sm font-semibold">{t("preview")}</h3>
          <ul className="mt-1 flex flex-col gap-1 text-sm">
            {filled.map((s) => {
              const parsed = parseWeighted(s.code, candidate);
              return (
                <li key={s.code} className="font-mono">
                  {parsed ? t("preview.row", { code: s.code, plu: parsed.plu, value: parsed.value }) : t("preview.fail", { code: s.code })}
                </li>
              );
            })}
          </ul>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button type="button" size="lg" disabled={pending} onClick={save}>
              {t("save")}
            </Button>
            {candidates.length > 1 && (
              <Button type="button" size="lg" variant="outline" onClick={() => setIndex((index + 1) % candidates.length)}>
                {t("other")}
              </Button>
            )}
          </div>
        </Card>
      )}

      <p className="text-sm text-pos-muted">{t("later")}</p>
    </div>
  );
}
