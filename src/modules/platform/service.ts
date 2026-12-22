import { randomBytes } from "node:crypto";
import { hash, verify } from "@node-rs/argon2";
import { AppError } from "@/lib/errors";
import { hashToken } from "@/modules/auth/service";
import {
  endAdminSession,
  findAdminForLogin,
  getAdminLockedUntil,
  leadCounts,
  listLeadRows,
  lookupAdminSession,
  recordAdminFailedLogin,
  resetAdminFailedLogin,
  startAdminSession,
  updateLeadRow,
  type LeadRow,
} from "./queries";
import {
  ADMIN_LOCK_MINUTES,
  ADMIN_MAX_FAILED_ATTEMPTS,
  ADMIN_SESSION_TTL_MS,
  adminLoginSchema,
  LEADS_PAGE_SIZE,
  leadIdSchema,
  LEAD_STATUSES,
  listLeadsSchema,
  updateLeadSchema,
} from "./schema";

// Algorithm.Argon2id = 2 (const enum недоступен при isolatedModules).
const ARGON2ID = 2;

export type CurrentAdmin = { id: string; login: string; fullName: string };

// Хэш для несуществующего логина: проверка пароля занимает то же время.
let dummyHash: Promise<string> | undefined;
const getDummyHash = () => (dummyHash ??= hash(randomBytes(16).toString("hex"), { algorithm: ARGON2ID }));

// Ошибки функций БД (RAISE EXCEPTION) превращаются в коды API.
function mapDbError(e: unknown): never {
  const message = e instanceof Error ? e.message : "";
  if (message.includes("ADMIN_UNAUTHENTICATED")) throw new AppError("UNAUTHENTICATED", "Not authenticated");
  if (message.includes("LEAD_NOT_FOUND")) throw new AppError("NOT_FOUND", "Lead not found");
  if (message.includes("LEAD_TRANSITION_INVALID")) throw new AppError("CONFLICT", "Status change is not allowed");
  if (message.includes("LEAD_PHONE_OPEN")) throw new AppError("CONFLICT", "Another open lead has this phone");
  throw e;
}

export async function adminLogin(raw: unknown) {
  const input = adminLoginSchema.parse(raw);

  const lockedUntil = await getAdminLockedUntil(input.login);
  if (lockedUntil && lockedUntil > new Date()) {
    throw new AppError("RATE_LIMITED", "Too many failed attempts, try again later");
  }

  const admin = await findAdminForLogin(input.login);
  const passwordOk = await verify(admin?.password_hash ?? (await getDummyHash()), input.password);
  if (!admin || !admin.is_active || !passwordOk) {
    await recordAdminFailedLogin(input.login, ADMIN_MAX_FAILED_ATTEMPTS, ADMIN_LOCK_MINUTES);
    throw new AppError("UNAUTHENTICATED", "Invalid login or password");
  }

  await resetAdminFailedLogin(input.login);
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + ADMIN_SESSION_TTL_MS);
  await startAdminSession(admin.admin_id, hashToken(token), expiresAt);
  const current: CurrentAdmin = { id: admin.admin_id, login: input.login, fullName: admin.full_name };
  return { token, expiresAt, admin: current };
}

export async function adminLogout(token: string | undefined): Promise<void> {
  if (token) await endAdminSession(hashToken(token));
}

export async function getCurrentAdmin(token: string | undefined): Promise<CurrentAdmin> {
  if (!token) throw new AppError("UNAUTHENTICATED", "Not authenticated");
  const row = await lookupAdminSession(hashToken(token));
  if (!row) throw new AppError("UNAUTHENTICATED", "Not authenticated");
  return { id: row.admin_id, login: row.login, fullName: row.full_name };
}

function toLeadDto(r: LeadRow) {
  return {
    id: r.id,
    name: r.name,
    phone: r.phone,
    storeName: r.store_name,
    city: r.city,
    productsRange: r.products_range,
    comment: r.comment,
    intent: r.intent,
    plan: r.plan,
    status: r.status,
    adminNote: r.admin_note,
    handledAt: r.handled_at ? r.handled_at.toISOString() : null,
    createdAt: r.created_at.toISOString(),
  };
}

export type LeadDto = ReturnType<typeof toLeadDto>;

// Символы шаблона LIKE в поиске ищутся как обычные.
const escapeLike = (v: string) => v.replace(/[\\%_]/g, (c) => `\\${c}`);

export async function listLeads(token: string | undefined, raw: unknown) {
  if (!token) throw new AppError("UNAUTHENTICATED", "Not authenticated");
  const input = listLeadsSchema.parse(raw);
  const pattern = input.q ? `%${escapeLike(input.q)}%` : null;
  try {
    const tokenHash = hashToken(token);
    const rows = await listLeadRows(tokenHash, input.status ?? null, pattern, LEADS_PAGE_SIZE, (input.page - 1) * LEADS_PAGE_SIZE);
    const counts = Object.fromEntries(LEAD_STATUSES.map((s) => [s, 0])) as Record<(typeof LEAD_STATUSES)[number], number>;
    for (const c of await leadCounts(tokenHash)) {
      if (c.status in counts) counts[c.status as keyof typeof counts] = Number(c.total);
    }
    return {
      items: rows.map(toLeadDto),
      total: rows.length > 0 ? Number(rows[0].total) : 0,
      page: input.page,
      pageSize: LEADS_PAGE_SIZE,
      counts,
    };
  } catch (e) {
    return mapDbError(e);
  }
}

export async function updateLead(token: string | undefined, rawId: string, raw: unknown) {
  if (!token) throw new AppError("UNAUTHENTICATED", "Not authenticated");
  const id = leadIdSchema.parse(rawId);
  const input = updateLeadSchema.parse(raw);
  try {
    const row = await updateLeadRow(hashToken(token), id, input.status ?? null, input.note ?? null);
    if (!row) throw new AppError("NOT_FOUND", "Lead not found");
    return toLeadDto(row);
  } catch (e) {
    if (e instanceof AppError) throw e;
    return mapDbError(e);
  }
}
