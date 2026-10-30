import { z } from "zod";
import { moneySchema, quantitySchema } from "@/modules/catalog/schema";

export const saleIdSchema = z.uuid();

export const createRefundSchema = z
  .object({
    clientUuid: z.uuid(),
    // Смена, в которой оформляется возврат (текущая открытая смена того, кто возвращает).
    shiftId: z.uuid(),
    reason: z.string().trim().min(3).max(200),
    items: z
      .array(z.object({ saleItemId: z.uuid(), qty: quantitySchema }))
      .min(1, "At least one item")
      .max(200),
    // Выплата деньгами по способам оплаты исходной продажи. CARD — возврат на карту выполняется вне системы (на терминале).
    // Монеты клиента, потраченные в чеке, сервер возвращает сам (доля, пропорциональная возврату); если возврат целиком закрыт ими,
    // выплат деньгами нет.
    payments: z.array(z.object({ method: z.enum(["CASH", "CARD"]), amount: moneySchema })).max(2),
  })
  .superRefine((v, ctx) => {
    if (new Set(v.items.map((i) => i.saleItemId)).size !== v.items.length) {
      ctx.addIssue({ code: "custom", message: "Duplicate sale item" });
    }
    if (new Set(v.payments.map((p) => p.method)).size !== v.payments.length) {
      ctx.addIssue({ code: "custom", message: "Duplicate payment method" });
    }
  });

export const refundPermissionSchema = z.object({ allowed: z.boolean() });
