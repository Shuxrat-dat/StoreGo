import type { Locale } from "./config";

// Тексты умного склада (минимальный остаток, список «мало на складе», текст уведомления).
// Отдельный файл, чтобы не пересекаться со словарём магазина (messages.ts).
const ru = {
  "minStock.label": "Минимальный остаток",
  "minStock.hint": "Когда остаток станет не больше этого числа, товар попадёт в список «мало на складе». 0 — не контролировать.",
  "minStock.error": "Введите число не меньше 0, не больше трёх знаков после запятой",
  "lowstock.title": "Мало на складе",
  "lowstock.badge": "Мало",
  "lowstock.empty": "Все товары выше минимального остатка",
  "lowstock.preview.hint": "Так будет выглядеть ежедневное сообщение владельцу и менеджеру. Отправка в Telegram пока не подключена.",
  "lowstock.header": "Склад: мало товара ({store}, {date})",
  "lowstock.line": "{name} — {qty} {unit} (минимум {min})",
  "lowstock.more": "… и ещё {count}",
} as const;

export type StockAlertKey = keyof typeof ru;

const uzLatn: Record<StockAlertKey, string> = {
  "minStock.label": "Minimal qoldiq",
  "minStock.hint": "Qoldiq shu sondan oshmay qolganda tovar «omborda kam» ro‘yxatiga tushadi. 0 — nazorat qilinmaydi.",
  "minStock.error": "0 dan kichik bo‘lmagan son kiriting, verguldan keyin uchtagacha raqam",
  "lowstock.title": "Omborda kam",
  "lowstock.badge": "Kam",
  "lowstock.empty": "Barcha tovarlar minimal qoldiqdan yuqori",
  "lowstock.preview.hint": "Egasi va menejerga har kuni shunday xabar boradi. Telegramga yuborish hali ulanmagan.",
  "lowstock.header": "Ombor: tovar kam ({store}, {date})",
  "lowstock.line": "{name} — {qty} {unit} (minimum {min})",
  "lowstock.more": "… yana {count} ta",
};

export const stockAlertMessages: Record<Locale, Record<StockAlertKey, string>> = { ru, "uz-Latn": uzLatn };

export function stockAlertTranslate(locale: Locale, key: StockAlertKey, vars?: Record<string, string | number>): string {
  const template = stockAlertMessages[locale][key];
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (_, name: string) => (name in vars ? String(vars[name]) : `{${name}}`));
}
