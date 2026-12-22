import { z } from "zod";

const percent = z.coerce
  .number()
  .min(0)
  .max(100)
  .refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-9, "Percent has at most two decimals");

// Настройки монет магазина: все три значения передаются целиком. 0 — выключено.
export const updateLoyaltySettingsSchema = z.object({
  accrualPercent: percent,
  maxRedeemPercent: percent,
  welcomeCoins: z.coerce.number().int().min(0).max(10_000_000),
});

// Ручная корректировка монет владельцем: знак + добавить, - убрать; причина обязательна.
export const adjustCoinsSchema = z.object({
  amount: z.number().int().refine((v) => v !== 0 && Math.abs(v) <= 100_000_000, "Amount must be a non-zero integer"),
  note: z.string().trim().min(3, "Note is required").max(200),
});
