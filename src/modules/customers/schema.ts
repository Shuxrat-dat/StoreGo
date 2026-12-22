import { z } from "zod";

// Телефон клиента приводится к +998XXXXXXXXX. Кассир может ввести 9 цифр без кода страны, с пробелами и скобками.
export function normalizePhone(raw: string): string | null {
  const digits = raw.trim().replace(/[\s\-()]/g, "");
  if (/^\d{9}$/.test(digits)) return `+998${digits}`;
  return /^\+?998\d{9}$/.test(digits) ? `+${digits.replace(/^\+/, "")}` : null;
}

const phone = z.string().transform((v, ctx) => {
  const normalized = normalizePhone(v);
  if (!normalized) {
    ctx.addIssue({ code: "custom", message: "Phone must be +998XXXXXXXXX" });
    return z.NEVER;
  }
  return normalized;
});

const name = z.string().trim().min(1, "Name is required").max(100);

export const createCustomerSchema = z.object({ name, phone });

export const updateCustomerSchema = z
  .object({ name: name.optional(), phone: phone.optional() })
  .refine((v) => v.name !== undefined || v.phone !== undefined, "Nothing to update");

export const customerIdSchema = z.uuid();

// q — часть имени или телефона. Для списка кабинета есть страница, для кассы — только первые строки.
export const searchCustomersSchema = z.object({
  q: z.string().trim().max(100).default(""),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
