import { z } from "zod";

export const MAX_REPORT_DAYS = 366;
export const DEFAULT_REPORT_DAYS = 7;

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

// Период: дни YYYY-MM-DD по времени Ташкента, включительно. Не указан — последние 7 дней по сегодня.
export const reportRangeSchema = z.object({
  from: day.optional(),
  to: day.optional(),
});

export const REPORT_SORTS = ["revenue", "profit", "qty"] as const;
export type ReportSort = (typeof REPORT_SORTS)[number];

export const productsQuerySchema = reportRangeSchema.extend({
  sort: z.enum(REPORT_SORTS).default("revenue"),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});

export const profitSettingsSchema = z.object({ adminProfitEnabled: z.boolean() });
