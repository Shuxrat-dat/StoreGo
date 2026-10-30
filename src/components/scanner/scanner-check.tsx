"use client";

import { Check, CircleAlert, ScanLine, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/page";
import type { Locale } from "@/lib/i18n/config";
import { scannerTranslate, type ScannerKey } from "@/lib/i18n/scanner-messages";
import { isEditableTarget } from "@/components/kassa/scan-capture";
import { buildReading, diagnose, summarize, type Finding, type ScanReading, type TypedChar } from "./scan-analysis";

// Пауза, после которой набор без Enter/Tab считается законченным (чтобы показать «скан без завершения»).
const IDLE_MS = 400;
const MAX_READINGS = 10;
const NEED = 3;

// Мастер проверки сканера (E2): ловит нажатия на всей странице, как касса, и показывает, что прислал сканер и примет ли такой скан касса.
// Ничего не отправляет на сервер и не сохраняет.
export function ScannerCheck({ locale }: { locale: Locale }) {
  const t = (key: ScannerKey, vars?: Record<string, string | number>) => scannerTranslate(locale, key, vars);
  const [readings, setReadings] = useState<ScanReading[]>([]);
  const chars = useRef<TypedChar[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    function finish(terminator: "Enter" | "Tab" | "none") {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      const typed = chars.current;
      chars.current = [];
      if (typed.length === 0) return;
      const reading = buildReading(typed, terminator);
      setReadings((cur) => [reading, ...cur].slice(0, MAX_READINGS));
    }

    function onKey(e: KeyboardEvent) {
      if (e.ctrlKey || e.altKey || e.metaKey || isEditableTarget(e.target as HTMLElement | null)) return;
      if (e.key === "Enter" || e.key === "Tab") {
        if (chars.current.length > 0) {
          // Enter/Tab скана не должен «нажимать» кнопку или переводить фокус.
          e.preventDefault();
          finish(e.key);
        }
        return;
      }
      if (e.key.length !== 1) return; // Shift, CapsLock и т.п. не рвут серию
      chars.current.push({ ch: e.key, at: performance.now() });
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => finish("none"), IDLE_MS);
    }

    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  const latest = readings[0] ?? null;
  const analysis = latest ? diagnose(latest) : null;
  const summary = summarize(readings, NEED);

  const icon = (level: Finding["level"]) =>
    level === "ok" ? <Check className="mt-0.5 size-4 shrink-0 text-emerald-600" aria-hidden /> : level === "warn" ? <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden /> : <CircleAlert className="mt-0.5 size-4 shrink-0 text-red-600" aria-hidden />;

  const verdictCls =
    summary.verdict === "ok" ? "bg-emerald-50 text-emerald-800" : summary.verdict === "warn" ? "bg-amber-50 text-amber-800" : summary.verdict === "error" ? "bg-red-50 text-red-700" : "bg-neutral-100 text-neutral-700";

  return (
    <div className="flex flex-col gap-6">
      <p className="text-neutral-600">{t("intro")}</p>
      <p className="text-sm text-amber-700">{t("notVerified")}</p>

      <Card>
        <div className="flex items-center gap-3">
          <span className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-pos-primary-soft text-pos-primary">
            <ScanLine className="size-6" aria-hidden />
          </span>
          <div className="min-w-0">
            <p className="text-lg font-semibold">{t("prompt")}</p>
            <p className="text-sm text-neutral-500">{t("prompt.hint")}</p>
          </div>
        </div>
        <p role="status" className={`mt-4 rounded-lg p-3 text-sm font-medium ${verdictCls}`}>
          {summary.verdict === "pending" ? t("verdict.pending", { count: Math.min(summary.count, NEED) }) : t(`verdict.${summary.verdict}` as ScannerKey)}
        </p>
      </Card>

      <Card title={t("latest")}>
        {!latest || !analysis ? (
          <p className="text-sm text-neutral-500">{t("empty")}</p>
        ) : (
          <div className="flex flex-col gap-3">
            <dl className="grid gap-2 text-sm sm:grid-cols-3">
              <div>
                <dt className="text-neutral-500">{t("code")}</dt>
                <dd className="break-all font-mono text-base font-semibold" data-testid="latest-code">
                  {latest.code}
                </dd>
              </div>
              <div>
                <dt className="text-neutral-500">{t("length", { n: latest.length })}</dt>
                <dd className="font-medium">&nbsp;</dd>
              </div>
              <div>
                <dt className="text-neutral-500">{t("ending")}</dt>
                <dd className="font-medium">{t(`ending.${latest.terminator}` as ScannerKey)}</dd>
              </div>
            </dl>
            <ul className="flex flex-col gap-2">
              {analysis.findings.map((f) => (
                <li key={f.id} className="flex items-start gap-2 text-sm">
                  {icon(f.level)}
                  <span>{t(`f.${f.id}` as ScannerKey, f.vars)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Card>

      <Card
        title={t("history")}
        actions={
          readings.length > 0 ? (
            <Button type="button" variant="outline" onClick={() => setReadings([])}>
              {t("clear")}
            </Button>
          ) : undefined
        }
      >
        {readings.length === 0 ? (
          <p className="text-sm text-neutral-500">{t("empty")}</p>
        ) : (
          <ul className="flex flex-col divide-y">
            {readings.map((r, i) => (
              <li key={`${i}-${r.code}`} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <span className="break-all font-mono">{r.code}</span>
                <span className="flex items-center gap-2 text-neutral-500">
                  {t(`ending.${r.terminator}` as ScannerKey)} · {r.avgGapMs} ms
                  {icon(diagnose(r).verdict)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title={t("setup")}>
        <ul className="flex list-disc flex-col gap-1.5 pl-5 text-sm text-neutral-700">
          <li>{t("setup.hid")}</li>
          <li>{t("setup.suffix")}</li>
          <li>{t("setup.layout")}</li>
          <li>{t("setup.notepad")}</li>
        </ul>
      </Card>
    </div>
  );
}
