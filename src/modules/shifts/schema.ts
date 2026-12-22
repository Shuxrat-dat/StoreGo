import { z } from "zod";
import { moneySchema } from "@/modules/catalog/schema";

export const openShiftSchema = z.object({
  registerId: z.uuid(),
  openingCash: moneySchema,
});

export const closeShiftSchema = z.object({
  countedCash: moneySchema,
});

export const shiftIdSchema = z.uuid();
