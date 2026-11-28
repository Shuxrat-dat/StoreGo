"use client";

import { MoneyInput } from "@/components/ui/money-input";
import { Lock, Unlock } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { formatMoney } from "@/lib/format";
import { useT } from "@/lib/i18n/client";
import {
  closeShiftRequest,
  normalizeAmount,
  openShiftRequest,
  pickRegister,
  type RegisterOption,
  type ShiftResult,
  type ShiftView,
} from "./shift-api";
import { formatTime } from "./time";

// Окно лежит поверх рабочей области (не поверх боковой панели, чтобы можно было выйти).
// top — поверх остальных окон (например, «Сессия истекла» над окном закрытия смены).
export function Modal({ icon, title, hint, children, top = false }: { icon: ReactNode; title: string; hint: string; children: ReactNode; top?: boolean }) {
  return (
    <div className={`absolute inset-0 ${top ? "z-20" : "z-10"} flex items-center justify-center bg-pos-ink/50 p-4`} role="dialog" aria-modal="true" aria-label={title}>
      <div className="w-full max-w-[440px] rounded-2xl bg-white p-6 shadow-pos-card">
        <div className="mb-1 flex items-center gap-3">
          <div className="flex size-10 items-center justify-center rounded-xl bg-pos-primary-soft text-pos-primary">{icon}</div>
          <h2 className="text-xl font-bold">{title}</h2>
        </div>
        <p className="mb-5 text-sm text-pos-muted">{hint}</p>
        {children}
      </div>
    </div>
  );
}

const inputCls =
  "h-11 w-full rounded-lg border border-pos-line bg-white px-3 text-right text-base font-semibold tabular-nums outline-none focus:border-pos-primary";
export const primaryBtn =
  "flex h-12 w-full items-center justify-center rounded-xl bg-pos-primary text-base font-bold text-white hover:brightness-110 disabled:opacity-50";

export function OpenShiftDialog({ registers, onSessionExpired }: { registers: RegisterOption[]; onSessionExpired?: () => void }) {
  const { t } = useT();
  const router = useRouter();
  const [chosen, setChosen] = useState("");
  const [cash, setCash] = useState("0");
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  // Выбранная касса, если она свободна; иначе первая свободная. Занятые кассы выбрать нельзя.
  const registerId = pickRegister(registers, chosen);
  const allBusy = registers.length > 0 && registerId === "";

  // Смену могли открыть или закрыть в другом окне: при возврате на вкладку берём свежее состояние с сервера.
  useEffect(() => {
    let last = 0;
    const refresh = () => {
      const now = Date.now();
      if (document.visibilityState !== "visible" || now - last < 3000) return;
      last = now;
      router.refresh();
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [router]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const amount = normalizeAmount(cash);
    if (!amount) return setError(t("pos.shift.error.amount"));
    setError(undefined);
    setPending(true);
    const result: ShiftResult = await openShiftRequest(registerId, amount);
    setPending(false);
    if (result.ok) return router.refresh();
    if (result.sessionExpired) return onSessionExpired?.();
    const c = result.conflict;
    if (c?.reason === "OWN_SHIFT_OPEN") setError(t("pos.shift.error.ownOpen", { register: c.registerName }));
    else if (c?.reason === "REGISTER_BUSY") setError(t("pos.shift.error.registerBusy", { register: c.registerName, cashier: c.cashierName, time: formatTime(c.openedAt) }));
    else setError(t(result.messageKey));
    // Свежее состояние: у своей смены окно закроется само, занятая касса отметится в списке.
    router.refresh();
  }

  return (
    <Modal icon={<Unlock className="size-5" aria-hidden />} title={t("pos.shift.openTitle")} hint={t("pos.shift.openHint")}>
      {registers.length === 0 ? (
        <p className="rounded-lg bg-pos-warning-soft p-3 text-sm font-medium text-pos-warning">{t("pos.shift.noRegister")}</p>
      ) : (
        <form onSubmit={submit} noValidate className="flex flex-col gap-4">
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            {t("pos.shift.register")}
            <select
              value={registerId}
              onChange={(e) => setChosen(e.target.value)}
              disabled={pending}
              className="h-11 rounded-lg border border-pos-line bg-white px-3 text-base outline-none focus:border-pos-primary"
            >
              {registers.map((r) => (
                <option key={r.id} value={r.id} disabled={r.busy !== null}>
                  {r.busy ? t("pos.shift.registerBusyOption", { name: r.name, cashier: r.busy.cashierName }) : r.name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            {t("pos.shift.openingCash")}
            <MoneyInput bare value={cash} onValueChange={setCash} disabled={pending} autoFocus className={inputCls} />
          </label>
          {allBusy && <p className="rounded-lg bg-pos-warning-soft p-3 text-sm font-medium text-pos-warning">{t("pos.shift.allBusy")}</p>}
          {error && (
            <p role="alert" className="text-sm font-medium text-pos-danger">
              {error}
            </p>
          )}
          <button type="submit" disabled={pending || allBusy} className={primaryBtn}>
            {t("pos.shift.open")}
          </button>
        </form>
      )}
    </Modal>
  );
}

// heldCount — отложенные чеки этой смены (H5): предупреждаем, после закрытия они удаляются (onClosed).
export function CloseShiftDialog({
  shift,
  onCancel,
  onSessionExpired,
  heldCount = 0,
  onClosed,
}: {
  shift: ShiftView;
  onCancel: () => void;
  onSessionExpired?: () => void;
  heldCount?: number;
  onClosed?: () => void;
}) {
  const { t } = useT();
  const router = useRouter();
  const [counted, setCounted] = useState("");
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const [closed, setClosed] = useState<ShiftView>();
  const cur = t("pos.currency");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const amount = normalizeAmount(counted);
    if (!amount) return setError(t("pos.shift.error.amount"));
    setError(undefined);
    setPending(true);
    const result = await closeShiftRequest(shift.id, amount);
    setPending(false);
    if (result.ok) {
      onClosed?.();
      return setClosed(result.shift);
    }
    if (result.sessionExpired) return onSessionExpired?.();
    setError(t(result.messageKey));
  }

  if (closed) {
    const diff = Number(closed.difference ?? "0");
    const label = diff === 0 ? t("pos.shift.diffOk") : diff < 0 ? t("pos.shift.diffShort") : t("pos.shift.diffOver");
    const tone = diff === 0 ? "text-pos-success" : diff < 0 ? "text-pos-danger" : "text-pos-warning";
    const show = (value?: string) => formatMoney(value ?? "0", cur);
    return (
      <Modal icon={<Lock className="size-5" aria-hidden />} title={t("pos.shift.closedTitle")} hint={`${closed.registerName}`}>
        <dl className="mb-5 flex flex-col gap-2 rounded-xl bg-pos-tint p-4 text-sm">
          <div className="flex justify-between">
            <dt className="text-pos-muted">{t("pos.shift.expected")}</dt>
            <dd className="font-semibold tabular-nums">{show(closed.expectedCash)}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-pos-muted">{t("pos.shift.counted")}</dt>
            <dd className="font-semibold tabular-nums">{show(closed.countedCash)}</dd>
          </div>
          <div className="mt-1 flex items-baseline justify-between border-t border-pos-line pt-2">
            <dt className="font-bold">{t("pos.shift.difference")}</dt>
            <dd className={`text-lg font-extrabold tabular-nums ${tone}`}>
              {label}: {show(closed.difference)}
            </dd>
          </div>
        </dl>
        <button type="button" onClick={() => router.refresh()} className={primaryBtn}>
          {t("pos.shift.done")}
        </button>
      </Modal>
    );
  }

  return (
    <Modal icon={<Lock className="size-5" aria-hidden />} title={t("pos.shift.closeTitle")} hint={t("pos.shift.closeHint")}>
      <form onSubmit={submit} noValidate className="flex flex-col gap-4">
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          {t("pos.shift.countedCash")}
          <MoneyInput bare value={counted} onValueChange={setCounted} disabled={pending} autoFocus className={inputCls} />
        </label>
        {heldCount > 0 && (
          <p role="alert" className="rounded-lg bg-pos-warning-soft px-3 py-2 text-sm font-semibold text-pos-warning">
            {t("pos.shift.heldWarning", { n: heldCount })}
          </p>
        )}
        {error && (
          <p role="alert" className="text-sm font-medium text-pos-danger">
            {error}
          </p>
        )}
        <div className="flex gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={pending}
            className="h-12 flex-1 rounded-xl border border-pos-line bg-white text-base font-semibold hover:bg-pos-tint disabled:opacity-50"
          >
            {t("pos.shift.cancel")}
          </button>
          <button type="submit" disabled={pending} className={`${primaryBtn} flex-1`}>
            {t("pos.store.closeShift")}
          </button>
        </div>
      </form>
    </Modal>
  );
}
