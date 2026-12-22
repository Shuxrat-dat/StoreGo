import { randomBytes } from "node:crypto";
import { AppError } from "@/lib/errors";
import type { Locale } from "@/lib/i18n/config";
import { notifyTranslate } from "@/lib/i18n/notify-messages";
import { assertCan, can } from "@/lib/permissions";
import { withTenant, type TenantTx } from "@/lib/tenant-context";
import { hashToken, type CurrentUser } from "@/modules/auth/service";
import { idSchema, updateRecipientSchema } from "./schema";
import { normalizeEvents } from "./event-types";
import { DEFAULT_SETTINGS, normalizeTypes, settingsFromRow, type ReportSettings } from "./settings";
import { getTelegramConfig, type TelegramClient } from "./telegram";

// Ссылка подключения одноразовая и действует 48 часов (решение владельца): её можно заранее отправить сотруднику.
export const LINK_CODE_TTL_MS = 48 * 60 * 60 * 1000;
const LISTED_ROLES = ["OWNER", "ADMIN", "STOREKEEPER"] as const;

const ownRecipient = (tx: TenantTx, userId: string) => tx.notificationRecipient.findUnique({ where: { userId } });

// Настройки отчётов получателя; без записи — значения по умолчанию (блоки по роли).
const settingsOf = (rec: Parameters<typeof settingsFromRow>[0] | null, role: string): ReportSettings =>
  rec ? settingsFromRow(rec, role) : { ...DEFAULT_SETTINGS, types: normalizeTypes(DEFAULT_SETTINGS.types, role), events: normalizeEvents(DEFAULT_SETTINGS.events, role) };

// Кладовщик получает уведомления только с разрешением владельца; кассир — никогда.
function assertCanReceive(actor: CurrentUser, recipient: { enabled: boolean } | null) {
  assertCan(actor, "notifications.receive", { notificationsGranted: recipient?.enabled === true });
}

export async function getNotificationState(actor: CurrentUser) {
  const config = getTelegramConfig();
  return withTenant(actor.tenantId, async (tx) => {
    const me = await ownRecipient(tx, actor.id);
    assertCanReceive(actor, me);
    const base = {
      telegram: { configured: config !== null, botUsername: config?.username ?? null },
      me: { userId: actor.id, enabled: me ? me.enabled : true, linked: me?.chatId != null, locale: (me?.locale ?? "ru") as Locale, settings: settingsOf(me, actor.role) },
    };
    if (!can(actor, "notifications.manage")) return { ...base, recipients: null };

    const users = await tx.user.findMany({
      where: { storeId: actor.storeId, isActive: true, role: { in: [...LISTED_ROLES] } },
      select: { id: true, fullName: true, role: true },
      orderBy: [{ role: "asc" }, { fullName: "asc" }],
    });
    const recs = await tx.notificationRecipient.findMany({
      where: { userId: { in: users.map((u) => u.id) } },
      select: { userId: true, enabled: true, chatId: true },
    });
    const byUser = new Map(recs.map((r) => [r.userId, r]));
    return {
      ...base,
      // chat_id наружу не отдаётся: только признак «подключён».
      recipients: users.map((u) => {
        const r = byUser.get(u.id);
        return { userId: u.id, fullName: u.fullName, role: u.role, enabled: r ? r.enabled : u.role !== "STOREKEEPER", linked: r?.chatId != null };
      }),
    };
  });
}

export async function createLinkCode(actor: CurrentUser) {
  const config = getTelegramConfig();
  const code = randomBytes(18).toString("base64url");
  const expiresAt = new Date(Date.now() + LINK_CODE_TTL_MS);
  await withTenant(actor.tenantId, async (tx) => {
    assertCanReceive(actor, await ownRecipient(tx, actor.id));
    if (!config) throw new AppError("INTERNAL", "Telegram is not configured");
    await tx.telegramLinkCode.deleteMany({ where: { userId: actor.id, usedAt: null } });
    await tx.telegramLinkCode.create({ data: { tenantId: actor.tenantId, userId: actor.id, codeHash: hashToken(code), expiresAt } });
  });
  return { url: `https://t.me/${config!.username}?start=${code}`, expiresAt: expiresAt.toISOString() };
}

export async function unlinkTelegram(actor: CurrentUser) {
  await withTenant(actor.tenantId, async (tx) => {
    assertCanReceive(actor, await ownRecipient(tx, actor.id));
    await tx.notificationRecipient.updateMany({ where: { userId: actor.id }, data: { chatId: null, linkedAt: null } });
    await tx.telegramLinkCode.deleteMany({ where: { userId: actor.id, usedAt: null } });
  });
  return { ok: true };
}

// enabled (разрешение) меняет только владелец и только для администратора и кладовщика; язык — только свой.
export async function updateRecipient(actor: CurrentUser, rawUserId: string, raw: unknown) {
  const userId = idSchema.parse(rawUserId);
  const input = updateRecipientSchema.parse(raw);
  return withTenant(actor.tenantId, async (tx) => {
    const me = await ownRecipient(tx, actor.id);
    assertCanReceive(actor, me);

    if (input.enabled !== undefined) {
      assertCan(actor, "notifications.manage");
      if (actor.role !== "OWNER" || userId === actor.id) throw new AppError("FORBIDDEN", "Forbidden");
      const target = await tx.user.findUnique({ where: { id: userId }, select: { id: true, role: true, isActive: true, storeId: true } });
      if (!target || target.storeId !== actor.storeId) throw new AppError("NOT_FOUND", "User not found");
      if (target.role !== "ADMIN" && target.role !== "STOREKEEPER") throw new AppError("FORBIDDEN", "Forbidden");
      await tx.notificationRecipient.upsert({
        where: { userId },
        create: { tenantId: actor.tenantId, userId, enabled: input.enabled },
        update: { enabled: input.enabled, ...(input.enabled ? {} : { chatId: null, linkedAt: null }) },
      });
    }
    if (input.locale !== undefined) {
      if (userId !== actor.id) throw new AppError("FORBIDDEN", "Forbidden");
      await tx.notificationRecipient.upsert({
        where: { userId },
        create: { tenantId: actor.tenantId, userId, locale: input.locale },
        update: { locale: input.locale },
      });
    }
    if (input.settings !== undefined) {
      // Настройки отчётов меняет только сам получатель; владелец чужие настройки не трогает.
      if (userId !== actor.id) throw new AppError("FORBIDDEN", "Forbidden");
      const current = settingsOf(await ownRecipient(tx, userId), actor.role);
      const next = {
        types: input.settings.types ? normalizeTypes(input.settings.types, actor.role) : current.types,
        mode: input.settings.mode ?? current.mode,
        minutes: input.settings.minutes ?? current.minutes,
        weeklyDay: input.settings.weeklyDay ?? current.weeklyDay,
        morning: input.settings.morning ?? current.morning,
        events: input.settings.events ? normalizeEvents(input.settings.events, actor.role) : current.events,
      };
      const data = {
        reportTypes: next.types,
        scheduleMode: next.mode,
        sendMinutes: next.minutes,
        weeklyDay: next.weeklyDay,
        morningEnabled: next.morning,
        eventTypes: next.events,
      };
      await tx.notificationRecipient.upsert({
        where: { userId },
        create: { tenantId: actor.tenantId, userId, ...data },
        update: data,
      });
    }
    const rec = await tx.notificationRecipient.findUnique({ where: { userId } });
    return {
      userId,
      enabled: rec?.enabled ?? true,
      linked: rec?.chatId != null,
      locale: (rec?.locale ?? "ru") as Locale,
      settings: settingsOf(rec, actor.role),
    };
  });
}

// Тестовое сообщение себе (вне очереди).
export async function sendTestMessage(actor: CurrentUser, client: TelegramClient | null) {
  if (!client) throw new AppError("INTERNAL", "Telegram is not configured");
  const rec = await withTenant(actor.tenantId, async (tx) => {
    const r = await ownRecipient(tx, actor.id);
    assertCanReceive(actor, r);
    return r;
  });
  if (!rec || rec.chatId === null) throw new AppError("CONFLICT", "Telegram is not linked");
  const result = await client.sendMessage(rec.chatId.toString(), notifyTranslate(rec.locale as Locale, "bot.test"));
  if (!result.ok) throw new AppError("CONFLICT", "Telegram delivery failed");
  return { ok: true };
}

// История отправок магазина: статусы и ошибки без содержимого отчёта.
export async function listOutbox(actor: CurrentUser) {
  assertCan(actor, "notifications.manage");
  const storeId = actor.storeId;
  const rows = await withTenant(actor.tenantId, (tx) =>
    tx.notificationOutbox.findMany({
      where: { report: { storeId: storeId ?? undefined } },
      orderBy: { createdAt: "desc" },
      take: 50,
      select: {
        id: true,
        status: true,
        attempts: true,
        lastError: true,
        sentAt: true,
        createdAt: true,
        nextAttemptAt: true,
        user: { select: { fullName: true, role: true } },
        report: { select: { reportDate: true } },
      },
    }),
  );
  return {
    items: rows.map((r) => ({
      id: r.id,
      status: r.status,
      attempts: r.attempts,
      lastError: r.lastError,
      sentAt: r.sentAt ? r.sentAt.toISOString() : null,
      createdAt: r.createdAt.toISOString(),
      nextAttemptAt: r.nextAttemptAt.toISOString(),
      recipient: r.user.fullName,
      role: r.user.role,
      reportDate: r.report.reportDate.toISOString().slice(0, 10),
    })),
  };
}

export async function retryOutbox(actor: CurrentUser, rawId: string) {
  assertCan(actor, "notifications.manage");
  const id = idSchema.parse(rawId);
  return withTenant(actor.tenantId, async (tx) => {
    const row = await tx.notificationOutbox.findFirst({ where: { id, report: { storeId: actor.storeId ?? undefined } }, select: { id: true, status: true } });
    if (!row) throw new AppError("NOT_FOUND", "Not found");
    if (row.status !== "FAILED") throw new AppError("CONFLICT", "Only failed messages can be retried");
    await tx.notificationOutbox.updateMany({
      where: { id, status: "FAILED" },
      data: { status: "PENDING", attempts: 0, nextAttemptAt: new Date(), lockedUntil: null, lastError: null },
    });
    return { id, status: "PENDING" };
  });
}
