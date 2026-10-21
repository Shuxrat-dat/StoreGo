import { z } from "zod";

export const listStockSchema = z.object({
  search: z.string().trim().max(100).optional(),
  negative: z.enum(["true", "false"]).optional(),
});

export const listMovementsSchema = z.object({
  productId: z.uuid(),
});
