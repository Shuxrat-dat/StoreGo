import { z } from "zod";
import { MIN_PASSWORD_LENGTH, normalizeLogin } from "@/modules/auth/schema";

// Роль владельца создать нельзя: он один на магазин.
export const STAFF_ROLES = ["ADMIN", "CASHIER", "STOREKEEPER"] as const;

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

const fullName = z.string().trim().min(1, "Full name is required").max(100);

export const staffIdSchema = z.uuid();

export const createStaffSchema = z.object({
  fullName,
  login,
  password,
  role: z.enum(STAFF_ROLES),
});

export const updateStaffSchema = z
  .object({
    fullName: fullName.optional(),
    role: z.enum(STAFF_ROLES).optional(),
    isActive: z.boolean().optional(),
    password: password.optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), "Nothing to update");
