import { z } from "zod";

export const NOTIFY_LOCALES = ["ru", "uz-Latn"] as const;

export const updateRecipientSchema = z
  .object({
    enabled: z.boolean().optional(),
    locale: z.enum(NOTIFY_LOCALES).optional(),
  })
  .refine((v) => v.enabled !== undefined || v.locale !== undefined, "Nothing to update");

export const idSchema = z.uuid();
