import { Prisma } from "@/generated/prisma/client";
import { formatMoney } from "@/lib/format";
import type { Locale } from "@/lib/i18n/config";
import { unitLabel } from "@/lib/i18n/messages";
import { notifyTranslate, type NotifyKey } from "@/lib/i18n/notify-messages";
import { withTenant, type TenantTx } from "@/lib/tenant-context";
import { formatQty } from "./digest";
import { EVENT_ROLES } from "./event-types";
import { sanitizeError } from "./telegram";
import { tashkentDate, tashkentTime } from "./report";

// Мгновенные уведомления (этап 4): возврат, открытие смены, товар закончился / ниже минимума, смена цены.
// Событие хранится снимком daily_reports (вид EVENT) и идёт в ту же очередь notification_outbox, что и отчёты,
// поэтому повторы, пауза и отвязка заблокированного чата работают так же.

// Виды и правила по ролям — в event-types.ts (без базы, их использует и страница настроек); здесь они доступны как раньше.
export { allowedEventsForRole, EVENT_TYPES, normalizeEvents, toggleEvent, type EventType } from "./event-types";

export type EventPayload =
  | { event: "refund"; number: number; saleNumber: number; total: string; reason: string; cashier: string }
  | { event: "shift_open"; cashier: string; register: string; openingCash: string }
  | { event: "low_stock"; level: "low" | "out"; name: string; unitCode: string; qty: string; minStock: string }
  | { event: "price_change"; name: string; from: string; to: string; by: string }
  | { event: "manual_price"; number: number; name: string; from: string; to: string; cashier: string }
  | {
      event: "stocktake";
      number: number;
      category: string | null;
      lines: number;
      shortageLines: number;
      surplusLines: number;
      shortageCost: string;
      surplusCost: string;
      by: string;
    }
  | { event: "write_off"; number: number; name: string; qty: string; unitCode: string; reason: string; note: string | null; totalCost: string; by: string };

export type EventSnapshot = EventPayload & { version: 1; storeName: string; at: string };

// Ставит событие в очередь получателям магазина, у которых этот вид включён. Нет получателей — ничего не создаётся.
export async function enqueueEvent(tenantId: string, storeId: string, payload: EventPayload, now = new Date()): Promise<{ recipients: number }> {
  return withTenant(tenantId, async (tx) => {
    const recipients = await tx.notificationRecipient.findMany({
      where: {
        enabled: true,
        chatId: { not: null },
        eventTypes: { has: payload.event },
        user: { isActive: true, storeId, role: { in: [...EVENT_ROLES[payload.event]] as ("OWNER" | "ADMIN" | "STOREKEEPER")[] } },
      },
      select: { userId: true },
    });
    if (recipients.length === 0) return { recipients: 0 };
    const store = await tx.store.findUnique({ where: { id: storeId }, select: { name: true } });
    const snapshot: EventSnapshot = { ...payload, version: 1, storeName: store?.name ?? "—", at: now.toISOString() };
    const report = await tx.dailyReport.create({
      data: { tenantId, storeId, reportDate: new Date(`${tashkentDate(now)}T00:00:00.000Z`), kind: "EVENT", snapshot: snapshot as unknown as Prisma.InputJsonValue },
      select: { id: true },
    });
    await tx.notificationOutbox.createMany({
      data: recipients.map((r) => ({ tenantId, reportId: report.id, userId: r.userId })),
      skipDuplicates: true,
    });
    return { recipients: recipients.length };
  });
}

// Какие товары продажа увела к минимуму или в ноль. Сообщение один раз на переход через порог, а не на каждую продажу:
// «заканчивается» — было выше минимума, стало не выше; «закончился» — было больше нуля, стало ноль или меньше.
// Товары без минимума (min_stock = 0) не отслеживаются. Вызывается внутри транзакции продажи после движений склада.
export async function detectLowStock(tx: TenantTx, storeId: string, sold: ReadonlyMap<string, Prisma.Decimal>): Promise<EventPayload[]> {
  if (sold.size === 0) return [];
  const ids = [...sold.keys()];
  const products = await tx.product.findMany({
    where: { id: { in: ids }, minStock: { gt: 0 } },
    select: { id: true, name: true, minStock: true, unit: { select: { code: true } } },
  });
  if (products.length === 0) return [];
  const balances = await tx.stockBalance.findMany({ where: { storeId, productId: { in: products.map((p) => p.id) } }, select: { productId: true, qty: true } });
  const afterBy = new Map(balances.map((b) => [b.productId, b.qty]));
  const zero = new Prisma.Decimal(0);
  const out: EventPayload[] = [];
  for (const p of products) {
    const after = afterBy.get(p.id) ?? zero;
    const before = after.plus(sold.get(p.id) ?? zero);
    const isOut = before.gt(zero) && after.lte(zero);
    const isLow = before.gt(p.minStock) && after.lte(p.minStock);
    if (isOut || isLow) {
      out.push({ event: "low_stock", level: isOut ? "out" : "low", name: p.name, unitCode: p.unit.code, qty: after.toFixed(3), minStock: p.minStock.toFixed(3) });
    }
  }
  return out;
}

// Для операций магазина: ошибка очереди саму операцию (возврат, смену, цену) не отменяет.
export async function tryEnqueueEvent(tenantId: string, storeId: string, payload: EventPayload): Promise<void> {
  try {
    await enqueueEvent(tenantId, storeId, payload);
  } catch (e) {
    console.error("[notifications] event enqueue failed:", sanitizeError(e instanceof Error ? e.message : "error"));
  }
}

// Текст события для получателя; null — этой роли такое событие не положено (сообщение отменяется).
export function renderEvent({ snapshot, role, locale }: { snapshot: EventSnapshot; role: string; locale: Locale }): string | null {
  if (!EVENT_ROLES[snapshot.event]?.includes(role)) return null;
  const t = (key: NotifyKey, vars?: Record<string, string | number>) => notifyTranslate(locale, key, vars);
  const money = (v: string) => formatMoney(v, t("report.currency"));
  const common = { store: snapshot.storeName, time: tashkentTime(new Date(snapshot.at)) };
  switch (snapshot.event) {
    case "refund":
      return t("event.refund", { ...common, number: snapshot.number, sale: snapshot.saleNumber, amount: money(snapshot.total), cashier: snapshot.cashier, reason: snapshot.reason });
    case "shift_open":
      return t("event.shiftOpen", { ...common, cashier: snapshot.cashier, register: snapshot.register, amount: money(snapshot.openingCash) });
    case "low_stock":
      return t(snapshot.level === "out" ? "event.lowStock.out" : "event.lowStock.low", {
        ...common,
        name: snapshot.name,
        qty: formatQty(snapshot.qty),
        unit: unitLabel(locale, snapshot.unitCode),
        min: formatQty(snapshot.minStock),
      });
    case "price_change":
      return t("event.price", { ...common, name: snapshot.name, from: money(snapshot.from), to: money(snapshot.to), by: snapshot.by });
    case "manual_price":
      return t("event.manualPrice", { ...common, number: snapshot.number, name: snapshot.name, from: money(snapshot.from), to: money(snapshot.to), cashier: snapshot.cashier });
    case "stocktake":
      return t("event.stocktake", {
        ...common,
        number: snapshot.number,
        scope: snapshot.category ? t("event.stocktake.category", { name: snapshot.category }) : t("event.stocktake.all"),
        lines: snapshot.lines,
        shortage: money(snapshot.shortageCost),
        shortageLines: snapshot.shortageLines,
        surplus: money(snapshot.surplusCost),
        surplusLines: snapshot.surplusLines,
        by: snapshot.by,
      });
    case "write_off":
      return t("event.writeOff", {
        ...common,
        number: snapshot.number,
        name: snapshot.name,
        qty: formatQty(snapshot.qty),
        unit: unitLabel(locale, snapshot.unitCode),
        reason: t(`writeOff.reason.${snapshot.reason}` as NotifyKey) + (snapshot.note ? ` (${snapshot.note})` : ""),
        amount: money(snapshot.totalCost),
        by: snapshot.by,
      });
    default:
      return null;
  }
}
