import type { MessageKey } from "@/lib/i18n/messages";
import { moneySchema } from "@/modules/catalog/schema";

// Логика окна «Добавить товар» на кассе: проверка двух полей и тело запроса. Без React и сети — покрыта тестами.
export type QuickProductErrors = { name?: MessageKey; price?: MessageKey };

// Цена приходит из MoneyInput уже чистой ("18000" или "18000.5"); запятую на всякий случай превращаем в точку.
export const cleanPrice = (v: string) => v.replace(/\s/g, "").replace(",", ".");

export function validateQuickProduct(name: string, price: string): QuickProductErrors {
  const e: QuickProductErrors = {};
  if (!name.trim() || name.trim().length > 200) e.name = "pos.quick.err.name";
  const p = cleanPrice(price);
  if (!moneySchema.safeParse(p).success || !(Number(p) > 0)) e.price = "pos.quick.err.price";
  return e;
}

export function quickProductPayload(code: string | null, name: string, price: string) {
  return { name: name.trim(), salePrice: cleanPrice(price), ...(code ? { barcode: code } : {}) };
}

// Ответ сервера на неудачу -> текст для окна (код ошибки приходит в { error: { code } }).
export function quickProductError(status: number, code: string | undefined): MessageKey {
  if (code === "CONFLICT") return "pos.quick.err.taken";
  if (code === "FORBIDDEN" || status === 403) return "pos.quick.err.forbidden";
  return "pos.quick.err.generic";
}
