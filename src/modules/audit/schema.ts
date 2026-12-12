import { z } from "zod";

// Действия журнала (T15). Список закрытый: новое действие добавляется здесь и в подписях интерфейса.
export const AUDIT_ACTIONS = [
  "auth.login",
  "product.price",
  "product.barcode.delete",
  "product.delete",
  "product.archive",
  "product.restore",
  "purchase.create",
  "shift.open",
  "shift.close",
  "sale.create",
  "sale.price_override",
  "refund.create",
  "debt.payment",
  "stocktake.post",
  "stocktake.cancel",
  "stock.write_off",
  "supplier.payment",
  "receipt.copy",
  "stock_ai.upload",
  "stock_ai.extract",
  "scale.sync",
  "weighed.setup",
] as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[number];

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const listAuditSchema = z.object({
  userId: z.uuid().optional(),
  action: z.enum(AUDIT_ACTIONS).optional(),
  from: date.optional(), // день по времени Ташкента, включительно
  to: date.optional(), // день по времени Ташкента, включительно
  before: z.iso.datetime({ offset: true }).optional(), // следующая страница: записи старше этой даты
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
