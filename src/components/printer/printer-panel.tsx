"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/page";
import type { Locale } from "@/lib/i18n/config";
import { printerTranslate, type PrinterKey } from "@/lib/i18n/printer-messages";
import { loadPrintWidth, type PrintWidth } from "@/components/kassa/print-width";

export type PrinterStatus = { mode: "off" | "windows" | "network"; target: string | null; codepage: number; drawer: boolean; problem: string | null };
type Message = { kind: "ok" | "error"; text: string };

// Состояние принтера и кнопки проверки: тестовая печать и открытие ящика. Настройки меняются в .env, не здесь.
export function PrinterPanel({ locale, status }: { locale: Locale; status: PrinterStatus }) {
  const t = (key: PrinterKey, vars?: Record<string, string | number>) => printerTranslate(locale, key, vars);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);
  const [width, setWidth] = useState<PrintWidth>(() => loadPrintWidth());
  const enabled = status.mode !== "off";

  async function call(path: string, body?: unknown) {
    setPending(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/v1/printer/${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });
      const data = await res.json().catch(() => null);
      if (res.ok) setMessage({ kind: "ok", text: t("sent") });
      else if (res.status === 403) setMessage({ kind: "error", text: t("err.forbidden") });
      else if (data?.error?.details?.reason === "PRINTER_OFF") setMessage({ kind: "error", text: t("err.off") });
      else if (data?.error?.details?.reason === "PRINTER_FAILED") setMessage({ kind: "error", text: t("err.failed", { detail: String(data.error.details.detail ?? "") }) });
      else setMessage({ kind: "error", text: t("err.generic") });
    } catch {
      setMessage({ kind: "error", text: t("err.network") });
    }
    setPending(false);
  }

  const row = (label: string, value: string) => (
    <div className="flex flex-wrap justify-between gap-2 py-1.5 text-sm">
      <dt className="text-neutral-500">{label}</dt>
      <dd className="font-medium">{value}</dd>
    </div>
  );

  return (
    <div className="flex flex-col gap-6">
      <p className="text-neutral-600">{t("intro")}</p>

      <Card>
        <h2 className="mb-2 text-lg font-semibold">{t("status")}</h2>
        <dl className="divide-y">
          {row(t("mode"), t(`mode.${status.mode}` as PrinterKey))}
          {status.target && row(t("target"), status.target)}
          {enabled && row(t("codepage"), `CP${status.codepage}`)}
          {enabled && row(t("drawer"), status.drawer ? t("drawer.on") : t("drawer.off"))}
        </dl>
        {status.problem && (
          <p role="alert" className="mt-3 rounded-md bg-amber-50 p-3 text-sm text-amber-800">
            {t("problem", { problem: status.problem })}
          </p>
        )}
      </Card>

      <Card>
        <h2 className="mb-1 text-lg font-semibold">{t("test")}</h2>
        <p className="mb-3 text-sm text-neutral-500">{t("testHint")}</p>
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-sm">
            {t("width")}
            <select value={width} onChange={(e) => setWidth(e.target.value === "58" ? "58" : "80")} disabled={pending} className="h-10 rounded-lg border border-input bg-background px-2">
              <option value="58">{t("width.58")}</option>
              <option value="80">{t("width.80")}</option>
            </select>
          </label>
          <Button type="button" size="lg" disabled={pending || !enabled} onClick={() => call("test", { width, locale })}>
            {t("test")}
          </Button>
          <Button type="button" size="lg" variant="outline" disabled={pending || !enabled} onClick={() => call("drawer")}>
            {t("drawerButton")}
          </Button>
        </div>
        {message && (
          <p role={message.kind === "error" ? "alert" : "status"} className={`mt-3 text-sm ${message.kind === "error" ? "text-red-600" : "text-green-700"}`}>
            {message.text}
          </p>
        )}
      </Card>

      <Card>
        <h2 className="mb-2 text-lg font-semibold">{t("setup")}</h2>
        <ul className="flex list-disc flex-col gap-1.5 pl-5 text-sm text-neutral-700">
          <li>{t("setup.windows")}</li>
          <li>{t("setup.network")}</li>
          <li>{t("setup.extra")}</li>
        </ul>
        <p className="mt-3 text-sm text-neutral-500">{t("setup.note")}</p>
      </Card>
    </div>
  );
}
