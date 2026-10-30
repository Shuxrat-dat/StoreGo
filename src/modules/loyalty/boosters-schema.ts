import { z } from "zod";

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be YYYY-MM-DD")
  .refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v), "Invalid date");

// Множитель ×N: от 1,1 до 10 с одним знаком после запятой.
const multiplier = z.coerce
  .number()
  .min(1.1)
  .max(10)
  .refine((v) => Math.abs(v * 10 - Math.round(v * 10)) < 1e-9, "Multiplier has at most one decimal");

const fields = {
  title: z.string().trim().min(1, "Title is required").max(100),
  multiplier,
  startsOn: isoDate,
  endsOn: isoDate,
  productIds: z.array(z.uuid()).min(1, "At least one product").max(200),
  isActive: z.boolean(),
};

export const createBoosterSchema = z
  .object({ ...fields, isActive: fields.isActive.default(true) })
  .refine((v) => v.endsOn >= v.startsOn, "End date is before start date")
  .refine((v) => new Set(v.productIds).size === v.productIds.length, "Duplicate product");

export const updateBoosterSchema = z
  .object({
    title: fields.title.optional(),
    multiplier: fields.multiplier.optional(),
    startsOn: fields.startsOn.optional(),
    endsOn: fields.endsOn.optional(),
    productIds: fields.productIds.optional(),
    isActive: fields.isActive.optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "Nothing to update")
  .refine((v) => v.productIds === undefined || new Set(v.productIds).size === v.productIds.length, "Duplicate product");

export const boosterIdSchema = z.uuid();
