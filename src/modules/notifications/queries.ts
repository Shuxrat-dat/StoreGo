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
