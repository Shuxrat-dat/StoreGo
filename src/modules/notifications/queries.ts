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
