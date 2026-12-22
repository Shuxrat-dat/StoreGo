import { z } from "zod";

export const ADMIN_SESSION_TTL_MS = 8 * 60 * 60 * 1000; // 8 ч от входа, без продления
export const ADMIN_MAX_FAILED_ATTEMPTS = 5;
export const ADMIN_LOCK_MINUTES = 15;
export const LEADS_PAGE_SIZE = 20;

export const LEAD_STATUSES = ["NEW", "IN_PROGRESS", "CONNECTED", "REJECTED"] as const;
// CONNECTED вручную не ставится: его поставит подключение магазина (следующий этап).
export const SETTABLE_STATUSES = ["NEW", "IN_PROGRESS", "REJECTED"] as const;

export type LeadStatus = (typeof LEAD_STATUSES)[number];

export const adminLoginSchema = z.object({
  login: z.string().trim().toLowerCase().min(3).max(100),
  password: z.string().min(1).max(200),
});

const emptyToUndefined = (v: unknown) => (v === "" || v === null ? undefined : v);

export const listLeadsSchema = z.object({
  status: z.preprocess(emptyToUndefined, z.enum(LEAD_STATUSES).optional()),
  q: z.preprocess(emptyToUndefined, z.string().trim().max(100).optional()),
  page: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(100000).default(1)),
});

// Заметка: управляющие символы (кроме перевода строки и табуляции) убираются.
const note = z
  .string()
  .max(2000)
  .transform((v) => v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim());

export const updateLeadSchema = z
  .object({
    status: z.enum(SETTABLE_STATUSES).optional(),
    note: note.optional(),
  })
  .refine((v) => v.status !== undefined || v.note !== undefined, "Nothing to update");

export const leadIdSchema = z.uuid();
