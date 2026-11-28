import { z } from "zod";
import { moneySchema, quantitySchema } from "@/modules/catalog/schema";

export const createSupplierSchema = z.object({
  name: z.string().trim().min(1).max(200),
  phone: z
    .string()
    .trim()
    .regex(/^\+?[0-9 ()-]{5,20}$/, "Phone must contain 5-20 digits")
    .nullish(),
});

export const createPurchaseSchema = z.object({
  supplierId: z.uuid().nullish(),
  // Дата прихода (YYYY-MM-DD); без даты — сегодня по Ташкенту.
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be YYYY-MM-DD")
    .optional(),
  // Долг поставщику (H4): неоплаченная часть прихода (0 — оплачен сразу) и срок оплаты YYYY-MM-DD.
  debtAmount: moneySchema.optional(),
  dueDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be YYYY-MM-DD")
    .nullish(),
  items: z
    .array(
      z.object({
        productId: z.uuid(),
        qty: quantitySchema,
        unitCost: moneySchema,
      }),
    )
    .min(1, "At least one item")
    .max(500),
});
