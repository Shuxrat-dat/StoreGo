import { z } from "zod";
import { moneySchema, quantitySchema } from "@/modules/catalog/schema";

export const createSaleSchema = z.object({
  clientUuid: z.uuid(),
  shiftId: z.uuid(),
  // Клиент (K1): необязательный; доступен с тарифа BUSINESS.
  customerId: z.uuid().nullish(),
  items: z
    .array(
      z.object({
        productId: z.uuid(),
        // Упаковка товара (F1b): qty — число упаковок, unitPrice — цена упаковки. Нет — продаётся базовая единица.
        packageId: z.uuid().nullish(),
        // Ручная цена (G3, D90): unitPrice — цена, введённая на кассе; нужно право sales.priceOverride.
        manualPrice: z.boolean().optional(),
        qty: quantitySchema,
        // Цена, которую видел кассир; сервер сверяет её с текущей ценой товара.
        unitPrice: moneySchema,
      }),
    )
    .min(1, "At least one item")
    .max(200),
  payments: z
    .array(
      z.object({
        // DEBT — в долг (насия, H1): нужен клиент и право sales.debt.
        method: z.enum(["CASH", "CARD", "COINS", "DEBT"]),
        amount: moneySchema,
      }),
    )
    .min(1, "At least one payment")
    .max(4)
    // Монетами — одной строкой: 1 монета = 1 сум (K2a).
    .refine((p) => p.filter((x) => x.method === "COINS").length <= 1, "Coins can be used once")
    .refine((p) => p.filter((x) => x.method === "DEBT").length <= 1, "Debt can be used once"),
});

export const listSalesSchema = z.object({
  shiftId: z.uuid().optional(),
});

export const saleIdSchema = z.uuid();
