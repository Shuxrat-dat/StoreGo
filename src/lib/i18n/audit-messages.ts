import type { Locale } from "./config";

// Тексты страницы «Журнал действий» (T15). Строки «line.*» — шаблоны описания записи по полям details.
const ru = {
  "title": "Журнал действий",
  "intro": "Кто и что делал в программе: вход, смены, продажи, возвраты, приход, изменение цен. Записи нельзя изменить или удалить. Время — по Ташкенту.",
  "filter.user": "Сотрудник",
  "filter.userAll": "Все сотрудники",
  "filter.action": "Действие",
  "filter.actionAll": "Все действия",
  "filter.from": "С даты",
  "filter.to": "По дату",
  "filter.apply": "Показать",
  "filter.reset": "Сбросить",
  "empty": "Записей пока нет",
  "more": "Показать более ранние",
  "error": "Не удалось показать журнал. Проверьте даты и попробуйте ещё раз.",
  "role.OWNER": "Владелец",
  "role.ADMIN": "Администратор",
  "role.CASHIER": "Кассир",
  "role.STOREKEEPER": "Кладовщик",
  "action.auth.login": "Вход",
  "action.product.price": "Цена товара",
  "action.product.barcode.delete": "Удаление штрихкода",
  "action.purchase.create": "Приход",
  "action.shift.open": "Смена открыта",
  "action.shift.close": "Смена закрыта",
  "action.sale.create": "Продажа",
  "action.refund.create": "Возврат",
  "action.receipt.copy": "Копия чека",
  "line.auth.login": "Вход в программу",
  "line.product.price": "«{name}»: цена {from} → {to}",
  "line.product.barcode.delete": "«{name}»: удалён штрихкод {code}",
  "line.purchase.create": "Приход №{number}: позиций {itemsCount}, на сумму {total}",
  "line.shift.open": "В кассе при открытии: {openingCash}",
  "line.shift.close": "Ожидалось {expectedCash}, пересчитано {countedCash}",
  "line.sale.create": "Чек №{number} на сумму {total}",
  "line.refund.create": "Возврат №{number} на сумму {total}. Причина: {reason}",
  "line.receipt.copy": "Копия чека №{number}",
  "line.unknown": "Запись без описания",
};

export type AuditKey = keyof typeof ru;

const uzLatn: Record<AuditKey, string> = {
  "title": "Harakatlar jurnali",
  "intro": "Dasturda kim nima qilgani: kirish, smenalar, sotuvlar, qaytarishlar, kirim, narxlarni o‘zgartirish. Yozuvlarni o‘zgartirib yoki o‘chirib bo‘lmaydi. Vaqt — Toshkent bo‘yicha.",
  "filter.user": "Xodim",
  "filter.userAll": "Barcha xodimlar",
  "filter.action": "Harakat",
  "filter.actionAll": "Barcha harakatlar",
  "filter.from": "Sanadan",
  "filter.to": "Sanagacha",
  "filter.apply": "Ko‘rsatish",
  "filter.reset": "Tozalash",
  "empty": "Hozircha yozuvlar yo‘q",
  "more": "Oldingilarini ko‘rsatish",
  "error": "Jurnalni ko‘rsatib bo‘lmadi. Sanalarni tekshirib, qayta urinib ko‘ring.",
  "role.OWNER": "Egasi",
  "role.ADMIN": "Administrator",
  "role.CASHIER": "Kassir",
  "role.STOREKEEPER": "Omborchi",
  "action.auth.login": "Kirish",
  "action.product.price": "Tovar narxi",
  "action.product.barcode.delete": "Shtrixkod oʻchirildi",
  "action.purchase.create": "Kirim",
  "action.shift.open": "Smena ochildi",
  "action.shift.close": "Smena yopildi",
  "action.sale.create": "Sotuv",
  "action.refund.create": "Qaytarish",
  "action.receipt.copy": "Chek nusxasi",
  "line.auth.login": "Dasturga kirish",
  "line.product.price": "«{name}»: narx {from} → {to}",
  "line.product.barcode.delete": "«{name}»: {code} shtrixkodi oʻchirildi",
  "line.purchase.create": "Kirim №{number}: pozitsiyalar {itemsCount}, summa {total}",
  "line.shift.open": "Ochilganda kassada: {openingCash}",
  "line.shift.close": "Kutilgan {expectedCash}, sanalgan {countedCash}",
  "line.sale.create": "Chek №{number}, summa {total}",
  "line.refund.create": "Qaytarish №{number}, summa {total}. Sabab: {reason}",
  "line.receipt.copy": "Chek nusxasi №{number}",
  "line.unknown": "Tavsifsiz yozuv",
};

export const auditMessages: Record<Locale, Record<AuditKey, string>> = { ru, "uz-Latn": uzLatn };

export function auditTranslate(locale: Locale, key: AuditKey, vars?: Record<string, string | number>): string {
  const template = auditMessages[locale][key];
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (_, name: string) => (name in vars ? String(vars[name]) : `{${name}}`));
}
