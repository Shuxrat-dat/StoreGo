"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { PLAN_PRICES, type Plan } from "@/lib/plans";
import { adminRequest } from "./admin-api";

type Props = {
  id: string;
  plan: Plan;
  status: string;
  periodEnd: string | null;
  daysLeft: number | null;
  isBlocked: boolean;
};

export function TenantSubscriptionManager({ id, plan, status, periodEnd, daysLeft, isBlocked }: Props) {
  const router = useRouter();
  const [showPayment, setShowPayment] = useState(false);
  const [months, setMonths] = useState(1);
  const [amount, setAmount] = useState(PLAN_PRICES[plan] ?? 100000);
  const [method, setMethod] = useState("TRANSFER");
  const [note, setNote] = useState("");
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const formattedEnd = periodEnd
    ? new Intl.DateTimeFormat("ru-RU", { dateStyle: "short", timeZone: "Asia/Tashkent" }).format(new Date(periodEnd))
    : "—";

  function handleMonthsChange(m: number) {
    setMonths(m);
    setAmount((PLAN_PRICES[plan] ?? 100000) * m);
  }

  async function handleRecordPayment(e: React.FormEvent) {
    e.preventDefault();
    setPending(true);
    setMessage(null);

    const res = await adminRequest("POST", `tenants/${id}/payment`, {
      amount,
      method,
      months,
      note,
    });

    setPending(false);
    if (res.ok) {
      setShowPayment(false);
      setMessage("Оплата записана! Подписка продлена.");
      router.refresh();
    } else {
      setMessage("Ошибка записи оплаты");
    }
  }

  async function toggleStatus() {
    const nextStatus = isBlocked ? "ACTIVE" : "SUSPENDED";
    if (!confirm(isBlocked ? "Возобновить работу кассы?" : "Приостановить подписку и заблокировать кассу?")) return;

    setPending(true);
    setMessage(null);

    const res = await adminRequest("PATCH", `tenants/${id}/subscription`, { status: nextStatus });
    setPending(false);

    if (res.ok) {
      router.refresh();
    } else {
      setMessage("Ошибка смены статуса");
    }
  }

  return (
    <div className="flex flex-col gap-2 rounded-lg border bg-neutral-50/50 p-3 text-sm dark:bg-neutral-900/50">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="font-medium text-neutral-600 dark:text-neutral-400">Подписка:</span>
          {status === "ACTIVE" && (
            <span className="inline-flex items-center rounded-md bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300">
              Активна (до {formattedEnd})
            </span>
          )}
          {status === "TRIAL" && (
            <span className="inline-flex items-center rounded-md bg-blue-100 px-2 py-0.5 text-xs font-semibold text-blue-800 dark:bg-blue-950/50 dark:text-blue-300">
              Тест (до {formattedEnd})
            </span>
          )}
          {status === "PAST_DUE" && (
            <span className="inline-flex items-center rounded-md bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800 dark:bg-amber-950/50 dark:text-amber-300">
              Льготный период (осталось {daysLeft} дн.)
            </span>
          )}
          {isBlocked && (
            <span className="inline-flex items-center rounded-md bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-800 dark:bg-red-950/50 dark:text-red-300">
              Касса заблокирована
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={pending}
            onClick={() => setShowPayment(!showPayment)}
          >
            {showPayment ? "Закрыть" : "💰 Записать оплату"}
          </Button>

          <Button
            type="button"
            size="sm"
            variant={isBlocked ? "default" : "secondary"}
            disabled={pending}
            onClick={toggleStatus}
          >
            {isBlocked ? "Возобновить" : "Приостановить"}
          </Button>
        </div>
      </div>

      {daysLeft !== null && !isBlocked && (
        <span className="text-xs text-neutral-500">
          Осталось дней: <strong className={daysLeft <= 3 ? "text-amber-600 font-bold" : ""}>{daysLeft}</strong>
        </span>
      )}

      {message && <p className="text-xs text-neutral-600">{message}</p>}

      {showPayment && (
        <form onSubmit={handleRecordPayment} className="mt-2 flex flex-col gap-3 rounded-lg border bg-white p-3 shadow-sm dark:bg-neutral-900">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-neutral-600 dark:text-neutral-400">Срок (мес.)</label>
              <select
                value={months}
                onChange={(e) => handleMonthsChange(Number(e.target.value))}
                className="h-9 w-full rounded border border-input bg-background px-2 text-sm"
              >
                <option value={1}>1 месяц</option>
                <option value={2}>2 месяца</option>
                <option value={3}>3 месяца</option>
                <option value={6}>6 месяцев</option>
                <option value={12}>12 месяцев (1 год)</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-neutral-600 dark:text-neutral-400">Сумма (сум)</label>
              <input
                type="number"
                min="0"
                step="1000"
                value={amount}
                onChange={(e) => setAmount(Number(e.target.value))}
                className="h-9 w-full rounded border border-input bg-background px-2 text-sm"
                required
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-neutral-600 dark:text-neutral-400">Способ оплаты</label>
              <select
                value={method}
                onChange={(e) => setMethod(e.target.value)}
                className="h-9 w-full rounded border border-input bg-background px-2 text-sm"
              >
                <option value="TRANSFER">Перевод (Payme/Click/карта)</option>
                <option value="CASH">Наличные</option>
                <option value="CARD">Терминал (карта)</option>
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-neutral-600 dark:text-neutral-400">Заметка / комментарий</label>
            <input
              type="text"
              placeholder="Например: перевёл на карту, чек в Telegram"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className="h-9 w-full rounded border border-input bg-background px-2 text-sm"
            />
          </div>

          <div className="flex justify-end gap-2">
            <Button type="button" size="sm" variant="outline" onClick={() => setShowPayment(false)}>
              Отмена
            </Button>
            <Button type="submit" size="sm" disabled={pending}>
              {pending ? "Сохранение..." : "Подтвердить продление"}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
