"use client";

import QRCode from "qrcode";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import type { Locale } from "@/lib/i18n/config";
import { notifyTranslate, type NotifyKey } from "@/lib/i18n/notify-messages";
import { allowedEventsForRole, toggleEvent } from "@/modules/notifications/event-types";
import { allowedTypesForRole, canReceiveMorning, formatMinutes, parseTime, SCHEDULE_MODES, toggleType, type ReportSettings } from "@/modules/notifications/settings";

// Пока открыта ссылка подключения, страница раз в 3 секунды спрашивает, подключился ли Telegram (не дольше 20 минут).
const LINK_POLL_MS = 3000;
const LINK_POLL_MAX = 400;

export type PanelState = {
  telegram: { configured: boolean; botUsername: string | null };
  me: { userId: string; enabled: boolean; linked: boolean; locale: Locale; settings: ReportSettings };
  recipients: { userId: string; fullName: string; role: string; enabled: boolean; linked: boolean }[] | null;
};
export type OutboxItem = {
  id: string;
  status: string;
  attempts: number;
  lastError: string | null;
  createdAt: string;
  reportDate: string;
  recipient: string;
};

type Message = { kind: "ok" | "error"; text: string };

export function NotificationsPanel({
  locale,
  state,
  outbox,
  canGrant,
  role,
}: {
  locale: Locale;
  state: PanelState;
  outbox: OutboxItem[] | null;
  canGrant: boolean;
  role: string;
}) {
  const router = useRouter();
  const t = (key: NotifyKey, vars?: Record<string, string | number>) => notifyTranslate(locale, key, vars);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);
  const [link, setLink] = useState<string | null>(null);
  // Отключение — в два шага: случайное нажатие рядом с «Проверить» не должно снимать привязку.
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [qr, setQr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const linked = state.me.linked;

  // QR рисуется в браузере: ссылка с одноразовым кодом никуда не отправляется.
  useEffect(() => {
    if (!link) return;
    let cancelled = false;
    QRCode.toDataURL(link, { margin: 1, width: 192 })
      .then((url) => {
        if (!cancelled) setQr(url);
      })
      .catch(() => {
        if (!cancelled) setQr(null);
      });
    return () => {
      cancelled = true;
    };
  }, [link]);

  // Автопроверка подключения: пока ссылка показана и Telegram не подключён.
  useEffect(() => {
    if (!link || linked) return;
    let tries = 0;
    const timer = setInterval(async () => {
      tries += 1;
      if (tries > LINK_POLL_MAX) {
        clearInterval(timer);
        return;
      }
      try {
        const res = await fetch("/api/v1/notifications", { cache: "no-store" });
        if (!res.ok) return;
        const data = await res.json().catch(() => null);
        if (data?.me?.linked === true) {
          clearInterval(timer);
          setLink(null);
          setMessage({ kind: "ok", text: t("settings.linkedNow") });
          router.refresh();
        }
      } catch {
        // Нет сети — попробуем в следующий раз.
      }
    }, LINK_POLL_MS);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [link, linked]);

  async function copyLink() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Буфер недоступен: ссылку можно выделить и скопировать вручную.
    }
  }

  async function act(method: string, path: string, body?: unknown, onOk?: (data: unknown) => void, okText?: string) {
    setPending(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/v1/notifications${path}`, {
        method,
        headers: { "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const data = await res.json().catch(() => null);
      if (res.ok) {
        onOk?.(data);
        if (okText) setMessage({ kind: "ok", text: okText });
        router.refresh();
      } else {
        const msg: string = data?.error?.message ?? "";
        const key: NotifyKey =
          res.status === 403
            ? "settings.error.forbidden"
            : msg.includes("not configured")
              ? "settings.error.notConfigured"
              : msg.includes("not linked")
                ? "settings.error.notLinked"
                : msg.includes("delivery failed")
                  ? "settings.error.sendFailed"
                  : "settings.error.generic";
        setMessage({ kind: "error", text: t(key) });
      }
    } catch {
      setMessage({ kind: "error", text: t("settings.error.network") });
    }
    setPending(false);
  }

  // Настройки отчётов меняются только для себя; сервер принимает только допустимые значения.
  const saveSettings = (settings: Record<string, unknown>) =>
    act("PATCH", `/recipients/${state.me.userId}`, { settings }, undefined, t("settings.reports.saved"));

  return (
    <div className="flex flex-col gap-8">
      <p className="text-neutral-600">{t("settings.intro")}</p>

      {!state.telegram.configured && (
        <p role="alert" className="rounded-md bg-amber-50 p-3 text-sm text-amber-800">
          {t("settings.notConfigured")}
        </p>
      )}

      <section className="flex flex-col gap-3">
        <h2 className="text-xl font-semibold">{t("settings.me")}</h2>
        <p className="text-base">
          {state.me.linked ? t("settings.linked") : t("settings.notLinked")}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="lg"
            disabled={pending || !state.telegram.configured}
            onClick={() => act("POST", "/telegram/link", undefined, (d) => setLink((d as { url: string }).url))}
          >
            {t("settings.connect")}
          </Button>
          {state.me.linked && (
            <>
              <Button type="button" size="lg" variant="outline" disabled={pending} onClick={() => act("POST", "/test", undefined, undefined, t("settings.testSent"))}>
                {t("settings.test")}
              </Button>
              {!confirmDisconnect && (
                <Button type="button" size="lg" variant="outline" disabled={pending} onClick={() => setConfirmDisconnect(true)}>
                  {t("settings.disconnect")}
                </Button>
              )}
            </>
          )}
        </div>
        {state.me.linked && confirmDisconnect && (
          <div role="alertdialog" aria-labelledby="disconnect-confirm" className="flex flex-col gap-3 rounded-md border border-amber-300 bg-amber-50 p-3">
            <p id="disconnect-confirm" className="text-base text-amber-900">
              {t("settings.disconnectConfirm")}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="lg"
                variant="destructive"
                disabled={pending}
                onClick={() => act("DELETE", "/telegram/link", undefined, () => setConfirmDisconnect(false))}
              >
                {t("settings.disconnectYes")}
              </Button>
              <Button type="button" size="lg" variant="outline" disabled={pending} onClick={() => setConfirmDisconnect(false)}>
                {t("settings.disconnectCancel")}
              </Button>
            </div>
          </div>
        )}
        {link && (
          <div className="flex flex-col gap-3 rounded-md border p-3 text-sm sm:flex-row sm:items-start">
            {qr && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={qr} alt={t("settings.qrAlt")} width={192} height={192} className="size-48 shrink-0 rounded-md border bg-white" />
            )}
            <div className="flex min-w-0 flex-col gap-2">
              <a href={link} target="_blank" rel="noopener noreferrer" className="break-all underline underline-offset-4">
                {link}
              </a>
              <span className="text-neutral-500">{t("settings.linkOpen")}</span>
              <div className="flex flex-wrap items-center gap-3">
                <Button type="button" variant="outline" onClick={copyLink}>
                  {copied ? t("settings.linkCopied") : t("settings.linkCopy")}
                </Button>
                {!linked && (
                  <span role="status" className="text-neutral-500">
                    {t("settings.waiting")}
                  </span>
                )}
              </div>
            </div>
          </div>
        )}
        <label className="flex items-center gap-3 text-base">
          {t("settings.language")}
          <select
            value={state.me.locale}
            disabled={pending}
            onChange={(e) => act("PATCH", `/recipients/${state.me.userId}`, { locale: e.target.value })}
            className="h-10 rounded-lg border border-input bg-background px-2"
          >
            <option value="ru">Русский</option>
            <option value="uz-Latn">O‘zbekcha</option>
          </select>
        </label>
        {message && (
          <p role={message.kind === "error" ? "alert" : "status"} className={`text-sm ${message.kind === "error" ? "text-red-600" : "text-green-700"}`}>
            {message.text}
          </p>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-xl font-semibold">{t("settings.reports")}</h2>
        <fieldset className="flex flex-col gap-2" disabled={pending}>
          <legend className="mb-1 text-sm text-neutral-600">{t("settings.reports.typesLabel")}</legend>
          {allowedTypesForRole(role).map((type) => (
            <label key={type} className="flex items-center gap-3 text-base">
              <input
                type="checkbox"
                className="size-5"
                checked={state.me.settings.types.includes(type)}
                onChange={() => saveSettings({ types: toggleType(state.me.settings.types, type, role) })}
              />
              {t(`set.type.${type}` as NotifyKey)}
            </label>
          ))}
        </fieldset>
        <label className="flex flex-wrap items-center gap-3 text-base">
          {t("settings.reports.modeLabel")}
          <select
            value={state.me.settings.mode}
            disabled={pending}
            onChange={(e) => saveSettings({ mode: e.target.value })}
            className="h-10 rounded-lg border border-input bg-background px-2"
          >
            {SCHEDULE_MODES.map((m) => (
              <option key={m} value={m}>
                {t(`set.mode.${m}` as NotifyKey)}
              </option>
            ))}
          </select>
        </label>
        {state.me.settings.mode !== "SHIFT_CLOSE" && (
          <label className="flex flex-wrap items-center gap-3 text-base">
            {t("settings.reports.timeLabel")}
            <input
              type="time"
              step={300}
              value={formatMinutes(state.me.settings.minutes)}
              disabled={pending}
              onChange={(e) => {
                const minutes = parseTime(e.target.value);
                if (minutes !== null) saveSettings({ minutes });
              }}
              className="h-10 rounded-lg border border-input bg-background px-2"
            />
          </label>
        )}
        {state.me.settings.mode === "WEEKLY" && (
          <label className="flex flex-wrap items-center gap-3 text-base">
            {t("settings.reports.dayLabel")}
            <select
              value={state.me.settings.weeklyDay}
              disabled={pending}
              onChange={(e) => saveSettings({ weeklyDay: Number(e.target.value) })}
              className="h-10 rounded-lg border border-input bg-background px-2"
            >
              {[1, 2, 3, 4, 5, 6, 7].map((n) => (
                <option key={n} value={n}>
                  {t(`set.dayLong.${n}` as NotifyKey)}
                </option>
              ))}
            </select>
          </label>
        )}
        {canReceiveMorning(role) && (
          <label className="flex items-center gap-3 text-base">
            <input
              type="checkbox"
              className="size-5"
              disabled={pending}
              checked={state.me.settings.morning}
              onChange={() => saveSettings({ morning: !state.me.settings.morning })}
            />
            {t("set.btn.morning")}
          </label>
        )}
        <p className="text-sm text-neutral-500">{t("set.note")}</p>
      </section>

      {allowedEventsForRole(role).length > 0 && (
        <section className="flex flex-col gap-3">
          <h2 className="text-xl font-semibold">{t("settings.events.title")}</h2>
          <fieldset className="flex flex-col gap-2" disabled={pending}>
            {allowedEventsForRole(role).map((event) => (
              <label key={event} className="flex items-center gap-3 text-base">
                <input
                  type="checkbox"
                  className="size-5"
                  checked={state.me.settings.events.includes(event)}
                  onChange={() => saveSettings({ events: toggleEvent(state.me.settings.events, event, role) })}
                />
                {t(`set.event.${event}` as NotifyKey)}
              </label>
            ))}
          </fieldset>
          <p className="text-sm text-neutral-500">{t("settings.events.note")}</p>
        </section>
      )}

      {state.recipients && (
        <section className="flex flex-col gap-3">
          <h2 className="text-xl font-semibold">{t("settings.recipients")}</h2>
          <p className="text-sm text-neutral-500">{t("settings.storekeeperNote")}</p>
          <ul className="flex flex-col divide-y rounded-lg border">
            {state.recipients.map((r) => (
              <li key={r.userId} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <span>
                  <span className="block font-medium">{r.fullName}</span>
                  <span className="block text-sm text-neutral-500">
                    {t(`settings.role.${r.role}` as NotifyKey)} ·{" "}
                    {!r.enabled ? t("settings.recipient.disabled") : r.linked ? t("settings.recipient.linked") : t("settings.recipient.notLinked")}
                  </span>
                </span>
                {canGrant && r.role !== "OWNER" && r.userId !== state.me.userId && (
                  <Button
                    type="button"
                    size="lg"
                    variant={r.enabled ? "outline" : "default"}
                    disabled={pending}
                    onClick={() => act("PATCH", `/recipients/${r.userId}`, { enabled: !r.enabled })}
                  >
                    {r.enabled ? t("settings.revoke") : t("settings.grant")}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {outbox && (
        <section className="flex flex-col gap-3">
          <h2 className="text-xl font-semibold">{t("settings.outbox")}</h2>
          {outbox.length === 0 ? (
            <p className="text-neutral-500">{t("settings.outbox.empty")}</p>
          ) : (
            <ul className="flex flex-col divide-y rounded-lg border">
              {outbox.map((o) => (
                <li key={o.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <span>
                    <span className="block font-medium">
                      {o.reportDate} · {o.recipient}
                    </span>
                    <span className="block text-sm text-neutral-500">
                      {t(`settings.status.${o.status}` as NotifyKey)} · {t("settings.attempts", { count: o.attempts })}
                      {o.lastError ? ` · ${o.lastError}` : ""}
                    </span>
                  </span>
                  {o.status === "FAILED" && (
                    <Button type="button" size="lg" variant="outline" disabled={pending} onClick={() => act("POST", `/outbox/${o.id}/retry`)}>
                      {t("settings.retry")}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
