import { z } from "zod";

export const recordPaymentSchema = z.object({
  amount: z.number().positive("Сумма должна быть больше нуля"),
  method: z.enum(["CASH", "CARD", "TRANSFER"]),
  months: z.number().int().min(1, "Минимум 1 месяц").max(24, "Максимум 24 месяца"),
  note: z.string().max(500).optional(),
});

export const setStatusSchema = z.object({
  status: z.enum(["ACTIVE", "SUSPENDED", "CANCELLED"]),
});
