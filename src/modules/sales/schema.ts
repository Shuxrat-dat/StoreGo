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
        method: z.enum(["CASH", "CARD"]),
        amount: moneySchema,
      }),
    )
    .min(1, "At least one payment")
    .max(2),
});

export const listSalesSchema = z.object({
  shiftId: z.uuid().optional(),
});

export const saleIdSchema = z.uuid();
