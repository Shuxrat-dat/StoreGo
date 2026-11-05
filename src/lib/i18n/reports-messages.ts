import type { Locale } from "./config";

// Тексты страницы «Отчёты» (T14): выручка, себестоимость и прибыль за период.
const ru = {
  "title": "Отчёты",
  "intro": "Выручка, себестоимость и прибыль за период. Возвраты вычтены. Дни считаются по Ташкенту.",
  "currency": "сум",
  "period.today": "Сегодня",
  "period.7": "7 дней",
  "period.30": "30 дней",
  "period.from": "С даты",
  "period.to": "По дату",
  "period.apply": "Показать",
  "period.current": "Период: {from} — {to}",
  "period.error": "Не удалось построить отчёт. Проверьте даты: начало не позже конца, не более 366 дней.",
  "card.revenue": "Выручка",
  "card.cost": "Себестоимость",
  "card.profit": "Прибыль",
  "card.sales": "Чеков",
  "card.refunds": "Возвратов",
  "card.refundsSum": "на {amount}",
  "hidden": "Себестоимость и прибыль скрыты: их показывает владелец.",
  "unknown": "По {count} позициям в чеках себестоимость не указана, поэтому прибыль завышена. Укажите закупочные цены в приходе.",
  "days.title": "По дням",
  "days.empty": "За этот период продаж нет",
  "days.sales": "чеков: {count}",
  "products.title": "По товарам",
  "products.empty": "За этот период товаров не продано",
  "products.sort": "Сортировка",
  "sort.revenue": "по выручке",
  "sort.profit": "по прибыли",
  "sort.qty": "по количеству",
  "products.costUnknown": "себестоимость не указана",
  "products.qty": "{qty} {unit}",
  "settings.title": "Прибыль для администратора",
  "settings.intro": "По умолчанию администратор видит только выручку. Включите, чтобы он видел и себестоимость с прибылью.",
  "settings.on": "Администратор видит прибыль",
  "settings.off": "Администратор не видит прибыль",
  "settings.enable": "Показывать администратору",
  "settings.disable": "Скрыть от администратора",
  "settings.error": "Не удалось сохранить настройку. Попробуйте ещё раз.",
};

export type ReportsKey = keyof typeof ru;

const uzLatn: Record<ReportsKey, string> = {
  "title": "Hisobotlar",
  "intro": "Davr uchun tushum, tannarx va foyda. Qaytarishlar ayirilgan. Kunlar Toshkent vaqti bo‘yicha.",
  "currency": "so‘m",
  "period.today": "Bugun",
  "period.7": "7 kun",
  "period.30": "30 kun",
  "period.from": "Sanadan",
  "period.to": "Sanagacha",
  "period.apply": "Ko‘rsatish",
  "period.current": "Davr: {from} — {to}",
  "period.error": "Hisobotni tuzib bo‘lmadi. Sanalarni tekshiring: boshi oxiridan keyin bo‘lmasin, 366 kundan oshmasin.",
  "card.revenue": "Tushum",
  "card.cost": "Tannarx",
  "card.profit": "Foyda",
  "card.sales": "Cheklar",
  "card.refunds": "Qaytarishlar",
  "card.refundsSum": "{amount} miqdorida",
  "hidden": "Tannarx va foydani egasi ko‘rsatadi, sizga yashirilgan.",
  "unknown": "Cheklardagi {count} ta pozitsiyada tannarx ko‘rsatilmagan, shuning uchun foyda oshirilgan. Kirimda xarid narxlarini kiriting.",
  "days.title": "Kunlar bo‘yicha",
  "days.empty": "Bu davrda sotuv yo‘q",
  "days.sales": "cheklar: {count}",
  "products.title": "Tovarlar bo‘yicha",
  "products.empty": "Bu davrda tovar sotilmagan",
  "products.sort": "Saralash",
  "sort.revenue": "tushum bo‘yicha",
  "sort.profit": "foyda bo‘yicha",
  "sort.qty": "miqdor bo‘yicha",
  "products.costUnknown": "tannarx ko‘rsatilmagan",
  "products.qty": "{qty} {unit}",
  "settings.title": "Administrator uchun foyda",
  "settings.intro": "Odatda administrator faqat tushumni ko‘radi. Tannarx va foydani ham ko‘rishi uchun yoqing.",
  "settings.on": "Administrator foydani ko‘radi",
  "settings.off": "Administrator foydani ko‘rmaydi",
  "settings.enable": "Administratorga ko‘rsatish",
  "settings.disable": "Administratordan yashirish",
  "settings.error": "Sozlamani saqlab bo‘lmadi. Qayta urinib ko‘ring.",
};

export const reportsMessages: Record<Locale, Record<ReportsKey, string>> = { ru, "uz-Latn": uzLatn };

export function reportsTranslate(locale: Locale, key: ReportsKey, vars?: Record<string, string | number>): string {
  const template = reportsMessages[locale][key];
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (_, name: string) => (name in vars ? String(vars[name]) : `{${name}}`));
}
