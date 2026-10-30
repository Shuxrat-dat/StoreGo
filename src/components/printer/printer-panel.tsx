"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card } from "@/components/ui/page";
import type { Locale } from "@/lib/i18n/config";
import { printerTranslate, type PrinterKey } from "@/lib/i18n/printer-messages";
import { loadPrintWidth, type PrintWidth } from "@/components/kassa/print-width";

type Mode = "off" | "windows" | "network";
export type PrinterSaved = { mode: Mode; name?: string; host?: string; port: number; codepage: 866 | 1251; drawer: boolean };
export type PrinterStatus = {
  source: "db" | "env";
  saved: PrinterSaved | null;
  mode: Mode;
  target: string | null;
  codepage: number;
  drawer: boolean;
  problem: string | null;
};
type Message = { kind: "ok" | "error"; text: string };
type Installed = { supported: boolean; items: string[]; error?: string };

// Значения формы: сохранённые настройки, а без них — то, что сейчас работает (из .env).
function formFrom(status: PrinterStatus): PrinterSaved {
  return (
    status.saved ?? {
      mode: status.mode,
      name: status.mode === "windows" ? (status.target ?? "") : "",
      host: status.mode === "network" ? (status.target?.split(":")[0] ?? "") : "",
      port: status.mode === "network" ? Number(status.target?.split(":")[1] ?? 9100) : 9100,
      codepage: status.codepage === 1251 ? 1251 : 866,
      drawer: status.drawer,
    }
  );
}

const selectCls = "h-10 w-full rounded-lg border border-input bg-background px-2.5 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

// Мастер подключения чекового принтера (E1) и проверка: выбрать принтер, сохранить, тестовая печать, ящик.
// Настройки хранятся в программе и важнее файла .env. Права проверяет сервер (владелец и администратор).
export function PrinterPanel({ locale, status }: { locale: Locale; status: PrinterStatus }) {
  const router = useRouter();
  const t = (key: PrinterKey, vars?: Record<string, string | number>) => printerTranslate(locale, key, vars);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);
  const [wizardMessage, setWizardMessage] = useState<Message | null>(null);
  const [width, setWidth] = useState<PrintWidth>(() => loadPrintWidth());
  const enabled = status.mode !== "off";

  const base = formFrom(status);
  const [mode, setMode] = useState<Mode>(base.mode);
  const [name, setName] = useState(base.name ?? "");
  const [host, setHost] = useState(base.host ?? "");
  const [port, setPort] = useState(String(base.port));
  const [codepage, setCodepage] = useState<866 | 1251>(base.codepage);
  const [drawer, setDrawer] = useState(base.drawer);
  const [installed, setInstalled] = useState<Installed | null>(null);

  async function loadInstalled() {
    try {
      const res = await fetch("/api/v1/printer/devices");
      setInstalled(res.ok ? ((await res.json()) as Installed) : { supported: true, items: [], error: "failed" });
    } catch {
      setInstalled({ supported: true, items: [], error: "failed" });
    }
  }
  // Список принтеров Windows подгружается один раз, когда выбран этот способ подключения.
  const wantList = mode === "windows";
  useEffect(() => {
    if (!wantList) return;
    let cancelled = false;
    fetch("/api/v1/printer/devices")
      .then((res) => (res.ok ? (res.json() as Promise<Installed>) : { supported: true, items: [], error: "failed" }))
      .catch(() => ({ supported: true, items: [], error: "failed" }))
      .then((list) => {
        if (!cancelled) setInstalled(list);
      });
    return () => {
      cancelled = true;
    };
  }, [wantList]);

  async function send(method: "PUT" | "DELETE", body?: unknown): Promise<PrinterStatus | null> {
    setPending(true);
    setWizardMessage(null);
    try {
      const res = await fetch("/api/v1/printer", { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
      if (res.ok) {
        const next = (await res.json()) as PrinterStatus;
        router.refresh();
        setPending(false);
        return next;
      }
      const error = (await res.json().catch(() => null))?.error;
      const text = res.status === 403 ? t("err.forbidden") : error?.details?.reason === "PRINTER_SETTINGS" ? t("wizard.err", { problem: String(error.details.problem ?? "") }) : t("err.generic");
      setWizardMessage({ kind: "error", text });
    } catch {
      setWizardMessage({ kind: "error", text: t("err.network") });
    }
    setPending(false);
    return null;
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const body = { mode, ...(mode === "windows" ? { name } : {}), ...(mode === "network" ? { host, port: Number(port) } : {}), codepage, drawer };
    if (await send("PUT", body)) setWizardMessage({ kind: "ok", text: t("wizard.saved") });
  }

  async function reset() {
    const next = await send("DELETE");
    if (!next) return;
    // После сброса форма показывает то, что работает теперь (настройки из .env).
    const form = formFrom(next);
    setMode(form.mode);
    setName(form.name ?? "");
    setHost(form.host ?? "");
    setPort(String(form.port));
    setCodepage(form.codepage);
    setDrawer(form.drawer);
    setWizardMessage({ kind: "ok", text: t("wizard.resetDone") });
  }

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
        <h2 className="mb-1 text-lg font-semibold">{t("wizard.title")}</h2>
        <p className="mb-4 text-sm text-neutral-500">{status.source === "db" ? t("wizard.source.db") : t("wizard.source.env")}</p>
        <form onSubmit={save} className="flex flex-col gap-4" noValidate>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="printer-mode">{t("wizard.mode")}</Label>
            <select id="printer-mode" value={mode} onChange={(e) => setMode(e.target.value as Mode)} disabled={pending} className={selectCls}>
              <option value="off">{t("mode.off")}</option>
              <option value="windows">{t("mode.windows")}</option>
              <option value="network">{t("mode.network")}</option>
            </select>
          </div>

          {mode === "windows" && (
            <div className="flex flex-col gap-2">
              <Label htmlFor="printer-pick">{t("wizard.printers")}</Label>
              <div className="flex gap-2">
                <select id="printer-pick" value={installed?.items.includes(name) ? name : ""} onChange={(e) => e.target.value && setName(e.target.value)} disabled={pending || !installed || installed.items.length === 0} className={selectCls}>
                  <option value="">{t("wizard.printers.pick")}</option>
                  {installed?.items.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
                <Button type="button" variant="outline" disabled={pending} onClick={() => void loadInstalled()}>
                  {t("wizard.printers.refresh")}
                </Button>
              </div>
              {installed && !installed.supported && <p className="text-sm text-amber-700">{t("wizard.printers.unsupported")}</p>}
              {installed?.supported && installed.error && <p className="text-sm text-amber-700">{t("wizard.printers.error")}</p>}
              {installed?.supported && !installed.error && installed.items.length === 0 && <p className="text-sm text-amber-700">{t("wizard.printers.empty")}</p>}
              <Label htmlFor="printer-name">{t("wizard.name")}</Label>
              <Input id="printer-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={200} disabled={pending} autoComplete="off" />
            </div>
          )}

          {mode === "network" && (
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="printer-host">{t("wizard.host")}</Label>
                <Input id="printer-host" value={host} onChange={(e) => setHost(e.target.value)} disabled={pending} autoComplete="off" />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="printer-port">{t("wizard.port")}</Label>
                <Input id="printer-port" value={port} onChange={(e) => setPort(e.target.value)} inputMode="numeric" disabled={pending} autoComplete="off" />
              </div>
            </div>
          )}

          {mode !== "off" && (
            <>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="printer-codepage">{t("wizard.codepage")}</Label>
                <select id="printer-codepage" value={codepage} onChange={(e) => setCodepage(e.target.value === "1251" ? 1251 : 866)} disabled={pending} className={selectCls}>
                  <option value="866">{t("wizard.codepage.866")}</option>
                  <option value="1251">{t("wizard.codepage.1251")}</option>
                </select>
              </div>
              <label className="flex min-h-11 items-center gap-3 text-sm">
                <input type="checkbox" checked={drawer} onChange={(e) => setDrawer(e.target.checked)} disabled={pending} className="size-5" />
                {t("wizard.drawer")}
              </label>
              <p className="text-sm text-amber-700">{t("wizard.notVerified")}</p>
            </>
          )}

          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="lg" disabled={pending}>
              {t("wizard.save")}
            </Button>
            {status.source === "db" && (
              <Button type="button" size="lg" variant="outline" disabled={pending} onClick={() => void reset()}>
                {t("wizard.reset")}
              </Button>
            )}
          </div>
          {wizardMessage && (
            <p role={wizardMessage.kind === "error" ? "alert" : "status"} className={`text-sm ${wizardMessage.kind === "error" ? "text-red-600" : "text-green-700"}`}>
              {wizardMessage.text}
            </p>
          )}
        </form>
      </Card>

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
