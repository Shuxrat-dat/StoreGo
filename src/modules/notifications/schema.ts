import { z } from "zod";
import { reportSettingsSchema } from "./settings";

export const NOTIFY_LOCALES = ["ru", "uz-Latn"] as const;

export const updateRecipientSchema = z
  .object({
    enabled: z.boolean().optional(),
    locale: z.enum(NOTIFY_LOCALES).optional(),
    // Блоки, режим и время отчётов: только для себя.
    settings: reportSettingsSchema.optional(),
  })
  .refine((v) => v.enabled !== undefined || v.locale !== undefined || v.settings !== undefined, "Nothing to update");

export const idSchema = z.uuid();
