import { z } from "zod";

export const MIN_PASSWORD_LENGTH = 8;

// Нормализация логина: trim, lower-case; телефон приводится к +998XXXXXXXXX.
export function normalizeLogin(raw: string): string | null {
  const value = raw.trim().toLowerCase();
  if (value.includes("@")) {
    return z.email().safeParse(value).success ? value : null;
  }
  const digits = value.replace(/[\s\-()]/g, "");
  return /^\+?998\d{9}$/.test(digits) ? `+${digits.replace(/^\+/, "")}` : null;
}

const login = z.string().transform((v, ctx) => {
  const normalized = normalizeLogin(v);
  if (!normalized) {
    ctx.addIssue({ code: "custom", message: "Login must be an email or a phone +998XXXXXXXXX" });
    return z.NEVER;
  }
  return normalized;
});

const password = z
  .string()
  .min(MIN_PASSWORD_LENGTH, `Password must be at least ${MIN_PASSWORD_LENGTH} characters`)
  .max(200);

export const registerSchema = z.object({
  tenantName: z.string().trim().min(1).max(100),
  storeName: z.string().trim().min(1).max(100),
  fullName: z.string().trim().min(1).max(100),
  login,
  password,
});

// При входе длину пароля не проверяем: ответ одинаков для любой ошибки данных.
export const loginSchema = z.object({
  login,
  password: z.string().min(1).max(200),
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
