import { z } from "zod";

export const LEAD_PRODUCT_RANGES = ["small", "medium", "large", "opening"] as const;
export const LEAD_INTENTS = ["demo", "callback"] as const;
export const LEAD_PLANS = ["start", "business", "pro"] as const;

// +998XXXXXXXXX: допускаются пробелы, скобки, дефисы. Коды операторов не проверяются.
export function normalizeLeadPhone(raw: string): string | null {
  const digits = raw.replace(/\D/g, "");
  if (digits.length === 9) return `+998${digits}`;
  if (digits.length === 12 && digits.startsWith("998")) return `+${digits}`;
  return null;
}

// Управляющие символы и лишние пробелы убираются: текст попадёт в уведомления и интерфейс администратора.
const text = (min: number, max: number) =>
  z
    .string()
    .transform((v) => v.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim())
    .pipe(z.string().min(min).max(max));

const phone = z
  .string()
  .max(30)
  .transform((v, ctx) => {
    const normalized = normalizeLeadPhone(v);
    if (!normalized) {
      ctx.addIssue({ code: "custom", message: "Phone must be +998XXXXXXXXX" });
      return z.NEVER;
    }
    return normalized;
  });

// Лишние поля (honeypot, время заполнения с лендинга) отбрасываются.
export const createLeadSchema = z.object({
  name: text(2, 100),
  phone,
  storeName: text(2, 150),
  city: text(2, 100),
  productsRange: z.enum(LEAD_PRODUCT_RANGES),
  comment: text(0, 1000).optional().default(""),
  intent: z.enum(LEAD_INTENTS),
  plan: z
    .union([z.enum(LEAD_PLANS), z.literal("")])
    .nullish()
    .transform((v) => v || null),
});

export type CreateLeadInput = z.infer<typeof createLeadSchema>;
