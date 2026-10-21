import { prisma } from "@/lib/db";
import type { Role } from "@/lib/permissions";
import { withTenant } from "@/lib/tenant-context";

export type LoginUserRow = {
  user_id: string;
  tenant_id: string;
  store_id: string | null;
  password_hash: string;
  full_name: string;
  role: Role;
  is_active: boolean;
};

export type SessionRow = {
  session_id: string;
  user_id: string;
  tenant_id: string;
  store_id: string | null;
  store_name: string | null;
  login: string;
  full_name: string;
  role: Role;
  expires_at: Date;
};

export async function findUserForLogin(login: string) {
  const rows = await prisma.$queryRaw<LoginUserRow[]>`SELECT * FROM auth_find_user_for_login(${login})`;
  return rows[0] ?? null;
}

export async function lookupSession(tokenHash: string) {
  const rows = await prisma.$queryRaw<SessionRow[]>`SELECT * FROM auth_lookup_session(${tokenHash})`;
  return rows[0] ?? null;
}

export async function registerTenant(args: {
  tenantName: string;
  storeName: string;
  login: string;
  passwordHash: string;
  fullName: string;
}) {
  const rows = await prisma.$queryRaw<{ tenant_id: string; store_id: string; user_id: string }[]>`
    SELECT * FROM auth_register_tenant(
      ${args.tenantName}, ${args.storeName}, ${args.login}, ${args.passwordHash}, ${args.fullName})`;
  return rows[0];
}

export async function createSession(args: {
  userId: string;
  tenantId: string;
  tokenHash: string;
  expiresAt: Date;
}) {
  await withTenant(args.tenantId, (tx) =>
    tx.session.create({
      data: {
        userId: args.userId,
        tenantId: args.tenantId,
        tokenHash: args.tokenHash,
        expiresAt: args.expiresAt,
      },
    }),
  );
}

export async function deleteSession(tenantId: string, tokenHash: string) {
  await withTenant(tenantId, (tx) => tx.session.deleteMany({ where: { tokenHash } }));
}

// --- Защита от подбора (таблица без данных магазина, tenant_id нет) ---

export async function getLockedUntil(login: string) {
  const row = await prisma.loginAttempt.findUnique({ where: { login } });
  return row?.lockedUntil ?? null;
}

// Атомарно: +1 неудача; на maxAttempts-й — блокировка и сброс счётчика.
export async function recordFailedLogin(login: string, maxAttempts: number, lockMinutes: number) {
  await prisma.$executeRaw`
    INSERT INTO login_attempts (login, failed_count, locked_until, updated_at)
    VALUES (${login}, 1, NULL, now())
    ON CONFLICT (login) DO UPDATE SET
      failed_count = CASE WHEN login_attempts.failed_count + 1 >= ${maxAttempts}::int THEN 0
                          ELSE login_attempts.failed_count + 1 END,
      locked_until = CASE WHEN login_attempts.failed_count + 1 >= ${maxAttempts}::int
                          THEN now() + make_interval(mins => ${lockMinutes}::int)
                          ELSE login_attempts.locked_until END,
      updated_at = now()`;
}

export async function resetFailedLogins(login: string) {
  await prisma.loginAttempt.deleteMany({ where: { login } });
}
