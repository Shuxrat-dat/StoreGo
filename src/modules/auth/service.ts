import { registrationOpen } from "@/lib/registration";
import { createHash, randomBytes } from "node:crypto";
import { hash, verify } from "@node-rs/argon2";
import { AppError } from "@/lib/errors";
import { recordAuditSafe } from "@/modules/audit/service";
import type { Role } from "@/lib/permissions";
import {
  createSession,
  deleteSession,
  findUserForLogin,
  getLockedUntil,
  lookupSession,
  recordFailedLogin,
  registerTenant,
  resetFailedLogins,
} from "./queries";
import { loginSchema, registerSchema } from "./schema";

export const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 ч от входа (открытый вопрос в DECISIONS)
export const MAX_FAILED_ATTEMPTS = 5;
export const LOCK_MINUTES = 15;

// Algorithm.Argon2id = 2 (const enum недоступен при isolatedModules).
const ARGON2ID = 2;
export const hashPassword = (password: string) => hash(password, { algorithm: ARGON2ID });

export type CurrentUser = {
  id: string;
  tenantId: string;
  storeId: string | null;
  storeName: string | null;
  login: string;
  fullName: string;
  role: Role;
};

export type AuthResult = { token: string; expiresAt: Date; user: CurrentUser };

export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

// Хэш для несуществующего логина: проверка пароля занимает то же время.
let dummyHash: Promise<string> | undefined;
const getDummyHash = () => (dummyHash ??= hashPassword(randomBytes(16).toString("hex")));

async function startSession(userId: string, tenantId: string) {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  await createSession({ userId, tenantId, tokenHash: hashToken(token), expiresAt });
  return { token, expiresAt };
}

export async function register(raw: unknown): Promise<AuthResult> {
  if (!registrationOpen()) throw new AppError("FORBIDDEN", "Registration is closed");
  const input = registerSchema.parse(raw);
  const passwordHash = await hashPassword(input.password);
  let ids;
  try {
    ids = await registerTenant({ ...input, passwordHash });
  } catch (e) {
    if (String(e).includes("users_login_key")) {
      throw new AppError("CONFLICT", "Login is already taken");
    }
    throw e;
  }
  const { token, expiresAt } = await startSession(ids.user_id, ids.tenant_id);
  return {
    token,
    expiresAt,
    user: {
      id: ids.user_id,
      tenantId: ids.tenant_id,
      storeId: ids.store_id,
      storeName: input.storeName,
      login: input.login,
      fullName: input.fullName,
      role: "OWNER",
    },
  };
}

export async function login(raw: unknown): Promise<AuthResult> {
  const input = loginSchema.parse(raw);

  const lockedUntil = await getLockedUntil(input.login);
  if (lockedUntil && lockedUntil > new Date()) {
    throw new AppError("RATE_LIMITED", "Too many failed attempts, try again later");
  }

  const user = await findUserForLogin(input.login);
  const passwordOk = await verify(user?.password_hash ?? (await getDummyHash()), input.password);
  if (!user || !user.is_active || !passwordOk) {
    await recordFailedLogin(input.login, MAX_FAILED_ATTEMPTS, LOCK_MINUTES);
    throw new AppError("UNAUTHENTICATED", "Invalid login or password");
  }

  await resetFailedLogins(input.login);
  const { token, expiresAt } = await startSession(user.user_id, user.tenant_id);
  // Полные данные (включая название магазина) отдаёт проверка сессии.
  const current = await getCurrentUser(token);
  await recordAuditSafe(current, { action: "auth.login", entity: "user", entityId: current.id });
  return { token, expiresAt, user: current };
}

export async function logout(token: string | undefined): Promise<void> {
  if (!token) return;
  const tokenHash = hashToken(token);
  // Магазин берём из самой сессии (RLS требует контекст tenant).
  const row = await lookupSession(tokenHash);
  if (row) await deleteSession(row.tenant_id, tokenHash);
}

// Проверка сессии для серверного кода (route handlers, позже — страницы).
export async function getCurrentUser(token: string | undefined): Promise<CurrentUser> {
  if (!token) throw new AppError("UNAUTHENTICATED", "Not authenticated");
  const row = await lookupSession(hashToken(token));
  if (!row) throw new AppError("UNAUTHENTICATED", "Not authenticated");
  return {
    id: row.user_id,
    tenantId: row.tenant_id,
    storeId: row.store_id,
    storeName: row.store_name,
    login: row.login,
    fullName: row.full_name,
    role: row.role,
  };
}
