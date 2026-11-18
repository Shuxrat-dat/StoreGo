import { prisma } from "@/lib/db";

// Операции по всем магазинам (рабочий процесс, бот) идут только через функции БД: у pos_app нет прав на эти данные напрямую.

export async function claimDue(limit: number) {
  return prisma.$queryRaw<{ outbox_id: string; tenant_id: string }[]>`SELECT * FROM notify_claim_due(${limit}::int)`;
}

export async function unreportedShifts(limit: number) {
  return prisma.$queryRaw<{ tenant_id: string; shift_id: string }[]>`SELECT * FROM notify_unreported_shifts(${limit}::int)`;
}

export async function confirmTelegramLink(codeHash: string, chatId: bigint) {
  const rows = await prisma.$queryRaw<{ out_user_id: string; out_full_name: string; out_locale: string }[]>`
    SELECT * FROM telegram_link_confirm(${codeHash}, ${chatId}::bigint)`;
  return rows[0] ?? null;
}

export async function getPollOffset(): Promise<number> {
  const rows = await prisma.$queryRaw<{ v: bigint | null }[]>`SELECT telegram_poll_offset() AS v`;
  return Number(rows[0]?.v ?? 0);
}

export async function savePollOffset(value: number) {
  await prisma.$executeRaw`SELECT telegram_poll_save(${value}::bigint)`;
}

export type ChatLink = {
  userId: string;
  tenantId: string;
  storeId: string | null;
  storeName: string | null;
  fullName: string;
  role: "OWNER" | "ADMIN" | "STOREKEEPER" | "CASHIER";
  locale: string;
  eligible: boolean;
};

// Все привязки этого чата. chat_id берётся только из пришедшего сообщения, магазин из текста пользователя не принимается.
export async function chatLinks(chatId: bigint): Promise<ChatLink[]> {
  const rows = await prisma.$queryRaw<
    { out_user_id: string; out_tenant_id: string; out_store_id: string | null; out_store_name: string | null; out_full_name: string; out_role: ChatLink["role"]; out_locale: string; out_eligible: boolean }[]
  >`SELECT * FROM telegram_chat_links(${chatId}::bigint)`;
  return rows.map((r) => ({
    userId: r.out_user_id,
    tenantId: r.out_tenant_id,
    storeId: r.out_store_id,
    storeName: r.out_store_name,
    fullName: r.out_full_name,
    role: r.out_role,
    locale: r.out_locale,
    eligible: r.out_eligible,
  }));
}

// Отвязка в этом чате: одного сотрудника или (userId = null) всех. Возвращает число отвязанных.
export async function unlinkChat(chatId: bigint, userId: string | null): Promise<number> {
  const rows = await prisma.$queryRaw<{ n: number }[]>`SELECT telegram_chat_unlink(${chatId}::bigint, ${userId}::uuid) AS n`;
  return rows[0]?.n ?? 0;
}

// Язык сообщений всех привязок этого чата. Возвращает число изменённых привязок (0 — чат ни к чему не подключён).
export async function saveChatLocale(chatId: bigint, locale: "ru" | "uz-Latn"): Promise<number> {
  const rows = await prisma.$queryRaw<{ n: number }[]>`SELECT telegram_chat_locale_save(${chatId}::bigint, ${locale}::text) AS n`;
  return rows[0]?.n ?? 0;
}

export type ChatSettings = { types: string[]; mode: string; minutes: number; weeklyDay: number; morning: boolean; events: string[] };

// Настройки привязки этого чата. Привязка другого чата не отдаётся (null).
export async function chatSettings(chatId: bigint, userId: string): Promise<ChatSettings | null> {
  const rows = await prisma.$queryRaw<
    { out_report_types: string[]; out_schedule_mode: string; out_send_minutes: number; out_weekly_day: number; out_morning_enabled: boolean; out_event_types: string[] }[]
  >`SELECT * FROM telegram_chat_settings(${chatId}::bigint, ${userId}::uuid)`;
  const r = rows[0];
  return r
    ? {
        types: r.out_report_types,
        mode: r.out_schedule_mode,
        minutes: r.out_send_minutes,
        weeklyDay: r.out_weekly_day,
        morning: r.out_morning_enabled,
        events: r.out_event_types,
      }
    : null;
}

// Сохраняет только переданные поля; число изменённых привязок (0 — привязка не этого чата).
export async function saveChatSettings(
  chatId: bigint,
  userId: string,
  patch: { types?: string[]; mode?: string; minutes?: number; weeklyDay?: number; morning?: boolean; events?: string[] },
): Promise<number> {
  const types = patch.types ?? null;
  const mode = patch.mode ?? null;
  const minutes = patch.minutes ?? null;
  const weeklyDay = patch.weeklyDay ?? null;
  const morning = patch.morning ?? null;
  const events = patch.events ?? null;
  const rows = await prisma.$queryRaw<{ n: number }[]>`
    SELECT telegram_chat_settings_save(${chatId}::bigint, ${userId}::uuid, ${types}::text[], ${mode}::text, ${minutes}::int, ${weeklyDay}::int, ${morning}::boolean, ${events}::text[]) AS n`;
  return rows[0]?.n ?? 0;
}

export type ScheduleCandidate = {
  tenantId: string;
  storeId: string;
  storeName: string;
  userId: string;
  role: string;
  mode: string;
  sendMinutes: number;
  weeklyDay: number;
  // Включена ли утренняя сводка (09:00).
  morning: boolean;
};

// Получатели отчётов по расписанию по всем магазинам (чат подключён, включён, активный сотрудник, не кассир):
// у кого вечерний отчёт (DAILY / WEEKLY) или включена утренняя сводка.
export async function scheduleCandidates(): Promise<ScheduleCandidate[]> {
  const rows = await prisma.$queryRaw<
    {
      out_tenant_id: string;
      out_store_id: string;
      out_store_name: string;
      out_user_id: string;
      out_role: string;
      out_mode: string;
      out_send_minutes: number;
      out_weekly_day: number;
      out_morning: boolean;
    }[]
  >`SELECT * FROM notify_schedule_candidates()`;
  return rows.map((r) => ({
    tenantId: r.out_tenant_id,
    storeId: r.out_store_id,
    storeName: r.out_store_name,
    userId: r.out_user_id,
    role: r.out_role,
    mode: r.out_mode,
    sendMinutes: r.out_send_minutes,
    weeklyDay: r.out_weekly_day,
    morning: r.out_morning,
  }));
}
