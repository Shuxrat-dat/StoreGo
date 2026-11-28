import { z } from "zod";
import { quantitySchema } from "@/modules/catalog/schema";

// Причины списания (H3, D94): просрочка, бой и порча, своё потребление, кража, другое.
export const WRITE_OFF_REASONS = ["EXPIRED", "DAMAGED", "OWN_USE", "THEFT", "OTHER"] as const;
export type WriteOffReason = (typeof WRITE_OFF_REASONS)[number];
// Для кражи и «другого» комментарий обязателен.
export const NOTE_REQUIRED: readonly WriteOffReason[] = ["THEFT", "OTHER"];

export const createWriteOffSchema = z
  .object({
    clientUuid: z.uuid(),
    productId: z.uuid(),
    qty: quantitySchema,
    reason: z.enum(WRITE_OFF_REASONS),
    note: z.string().trim().max(200).nullish(),
  })
  .superRefine((v, ctx) => {
    if (NOTE_REQUIRED.includes(v.reason) && (!v.note || v.note.length < 3)) {
      ctx.addIssue({ code: "custom", message: "Note is required for this reason", path: ["note"] });
    }
  });
