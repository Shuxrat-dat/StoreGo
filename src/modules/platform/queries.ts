import { prisma } from "@/lib/db";

// Все обращения к данным администратора идут только через функции admin_* (у pos_app нет прав на таблицы).

export type AdminLoginRow = { admin_id: string; password_hash: string; full_name: string; is_active: boolean };
export type AdminSessionRow = { admin_id: string; login: string; full_name: string; expires_at: Date };
export type LeadRow = {
  id: string;
  name: string;
  phone: string;
  store_name: string;
  city: string;
  products_range: string;
  comment: string;
  intent: string;
  plan: string | null;
  status: string;
  admin_note: string;
  handled_at: Date | null;
  created_at: Date;
};
export type LeadListRow = LeadRow & { total: bigint };

export async function findAdminForLogin(login: string) {
  const rows = await prisma.$queryRaw<AdminLoginRow[]>`SELECT * FROM admin_find_for_login(${login})`;
  return rows[0] ?? null;
}

export async function getAdminLockedUntil(login: string) {
  const rows = await prisma.$queryRaw<{ locked_until: Date | null }[]>`SELECT admin_login_lock(${login}) AS locked_until`;
  return rows[0]?.locked_until ?? null;
}

export async function recordAdminFailedLogin(login: string, maxAttempts: number, lockMinutes: number) {
  await prisma.$executeRaw`SELECT admin_record_failed_login(${login}, ${maxAttempts}::int, ${lockMinutes}::int)`;
}

export async function resetAdminFailedLogin(login: string) {
  await prisma.$executeRaw`SELECT admin_reset_failed_login(${login})`;
}

export async function startAdminSession(adminId: string, tokenHash: string, expiresAt: Date) {
  await prisma.$executeRaw`SELECT admin_start_session(${adminId}::uuid, ${tokenHash}, ${expiresAt}::timestamptz)`;
}

export async function lookupAdminSession(tokenHash: string) {
  const rows = await prisma.$queryRaw<AdminSessionRow[]>`SELECT * FROM admin_lookup_session(${tokenHash})`;
  return rows[0] ?? null;
}

export async function endAdminSession(tokenHash: string) {
  await prisma.$executeRaw`SELECT admin_logout(${tokenHash})`;
}

export async function listLeadRows(tokenHash: string, status: string | null, pattern: string | null, limit: number, offset: number) {
  return prisma.$queryRaw<LeadListRow[]>`
    SELECT * FROM admin_leads_list(${tokenHash}, ${status}::text, ${pattern}::text, ${limit}::int, ${offset}::int)`;
}

export async function leadCounts(tokenHash: string) {
  return prisma.$queryRaw<{ status: string; total: bigint }[]>`SELECT * FROM admin_leads_counts(${tokenHash})`;
}

export async function updateLeadRow(tokenHash: string, leadId: string, status: string | null, note: string | null) {
  const rows = await prisma.$queryRaw<LeadRow[]>`
    SELECT * FROM admin_lead_update(${tokenHash}, ${leadId}::uuid, ${status}::text, ${note}::text)`;
  return rows[0] ?? null;
}
