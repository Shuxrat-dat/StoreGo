import type { Locale } from "@/lib/i18n/config";
import { withTenant } from "@/lib/tenant-context";
import { renderEvent, type EventSnapshot } from "./events";
import { renderMorningBuy, renderMorningForRole, type BuySnapshot } from "./morning";
import { claimDue } from "./queries";
import { renderReportForRole, type DailyReportSnapshot } from "./report";
import { normalizeTypes } from "./settings";
import { sanitizeError, type TelegramClient } from "./telegram";

// Повторы с нарастающей паузой: после n-й неудачи ждём BACKOFF_MINUTES[n-1]; после MAX_ATTEMPTS — FAILED (повторить вручную).
export const BACKOFF_MINUTES = [1, 5, 15, 60, 180, 360, 720];
export const MAX_ATTEMPTS = 8;

export function nextDelayMs(attempts: number, retryAfterSec?: number): number {
  const base = (BACKOFF_MINUTES[Math.min(attempts, BACKOFF_MINUTES.length) - 1] ?? BACKOFF_MINUTES[BACKOFF_MINUTES.length - 1]) * 60_000;
  return Math.max(base, (retryAfterSec ?? 0) * 1000);
}

export type DispatchSummary = { claimed: number; sent: number; retried: number; failed: number; cancelled: number };

type Outcome = "sent" | "retried" | "failed" | "cancelled" | "skipped";

async function processOne(client: TelegramClient, tenantId: string, outboxId: string): Promise<Outcome> {
  const job = await withTenant(tenantId, async (tx) => {
    const o = await tx.notificationOutbox.findUnique({
      where: { id: outboxId },
      select: { id: true, status: true, attempts: true, userId: true, report: { select: { snapshot: true, kind: true } }, user: { select: { role: true, isActive: true } } },
    });
    if (!o || o.status !== "SENDING") return null;
    const recipient = await tx.notificationRecipient.findUnique({ where: { userId: o.userId } });
    return { o, recipient };
  });
  if (!job) return "skipped";

  const { o, recipient } = job;
  const cancel = (reason: string) =>
    withTenant(tenantId, (tx) =>
      tx.notificationOutbox.updateMany({ where: { id: outboxId, status: "SENDING" }, data: { status: "CANCELLED", lockedUntil: null, lastError: reason } }),
    );

  // Получатель мог измениться после постановки: отключён, отвязан, деактивирован.
  if (!o.user.isActive || !recipient || !recipient.enabled || recipient.chatId === null) {
    await cancel("recipient is not eligible");
    return "cancelled";
  }
  const snapshot = o.report.snapshot as unknown as DailyReportSnapshot;
  const locale = recipient.locale as Locale;
  // Утренняя сводка (MORNING) собирается по своим правилам и не зависит от блоков вечернего отчёта.
  // Мгновенное событие (EVENT): возврат, открытие смены, остатки, смена цены; вид уже выбран получателем при постановке.
  const text =
    o.report.kind === "EVENT"
      ? renderEvent({ snapshot: o.report.snapshot as unknown as EventSnapshot, role: o.user.role, locale })
      : o.report.kind === "MORNING"
        ? renderMorningForRole({ snapshot, role: o.user.role, locale })
        : o.report.kind === "MORNING_BUY"
          ? renderMorningBuy({ snapshot: o.report.snapshot as unknown as BuySnapshot, role: o.user.role, locale })
          : renderReportForRole({ snapshot, role: o.user.role, locale, types: normalizeTypes(recipient.reportTypes, o.user.role) });
  if (text === null) {
    await cancel("nothing to report");
    return "cancelled";
  }

  let result;
  try {
    result = await client.sendMessage(recipient.chatId.toString(), text);
  } catch (e) {
    result = { ok: false as const, kind: "retry" as const, error: e instanceof Error ? e.message : "send failed" };
  }

  return withTenant(tenantId, async (tx): Promise<Outcome> => {
    const guard = { id: outboxId, status: "SENDING" };
    if (result.ok) {
      await tx.notificationOutbox.updateMany({ where: guard, data: { status: "SENT", sentAt: new Date(), lockedUntil: null, lastError: null } });
      return "sent";
    }
    const lastError = sanitizeError(result.error);
    if (result.kind === "blocked") {
      // Бот заблокирован или чат не найден: повторы бессмысленны, привязку снимаем.
      await tx.notificationOutbox.updateMany({ where: guard, data: { status: "FAILED", lockedUntil: null, lastError } });
      await tx.notificationRecipient.updateMany({ where: { userId: o.userId }, data: { chatId: null, linkedAt: null } });
      return "failed";
    }
    if (result.kind === "permanent" || o.attempts >= MAX_ATTEMPTS) {
      await tx.notificationOutbox.updateMany({ where: guard, data: { status: "FAILED", lockedUntil: null, lastError } });
      return "failed";
    }
    await tx.notificationOutbox.updateMany({
      where: guard,
      data: {
        status: "PENDING",
        lockedUntil: null,
        lastError,
        nextAttemptAt: new Date(Date.now() + nextDelayMs(o.attempts, "retryAfterSec" in result ? result.retryAfterSec : undefined)),
      },
    });
    return "retried";
  });
}

// Один проход отправки: забирает готовые сообщения и отправляет. Безопасно запускать из нескольких процессов.
export async function dispatchDue(client: TelegramClient, limit = 20): Promise<DispatchSummary> {
  const claimed = await claimDue(limit);
  const summary: DispatchSummary = { claimed: claimed.length, sent: 0, retried: 0, failed: 0, cancelled: 0 };
  for (const c of claimed) {
    const outcome = await processOne(client, c.tenant_id, c.outbox_id);
    if (outcome === "sent") summary.sent++;
    else if (outcome === "retried") summary.retried++;
    else if (outcome === "failed") summary.failed++;
    else if (outcome === "cancelled") summary.cancelled++;
  }
  return summary;
}
