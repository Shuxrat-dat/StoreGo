import { z } from "zod";
import { moneySchema } from "@/modules/catalog/schema";

// Погашение долга (насия, H1): на кассе в открытой смене; clientUuid создаётся на кассе (повтор не создаёт второе погашение).
export const payDebtSchema = z.object({
  clientUuid: z.uuid(),
  shiftId: z.uuid(),
  method: z.enum(["CASH", "CARD"]),
  amount: moneySchema,
});

export const listDebtorsSchema = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
