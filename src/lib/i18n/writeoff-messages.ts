import type { Locale } from "./config";

// Тексты списания (H3): отдельный словарь, без серверных импортов — используется и в клиентских компонентах.
const ru = {
  title: "Списание",
  hint: "Просрочка, бой, своё потребление, кража. Остаток уменьшится сразу, владелец получит сообщение в Telegram.",
  "scan.label": "Штрихкод или название товара",
  "scan.placeholder": "Отсканируйте товар или введите название и нажмите Enter",
  "scan.find": "Найти",
  "scan.notFound": "Товар не найден: {code}",
  "scan.network": "Нет связи с сервером. Повторите",
  stockNow: "Остаток сейчас: {qty}",
  qty: "Сколько списать, {unit}",
  reason: "Причина",
  note: "Комментарий",
  noteRequired: "Комментарий (обязательно, от 3 символов)",
  "reason.EXPIRED": "Просрочка",
  "reason.DAMAGED": "Бой и порча",
  "reason.OWN_USE": "Своё потребление",
  "reason.THEFT": "Кража",
  "reason.OTHER": "Другое",
  submit: "Списать",
  change: "Другой товар",
  confirm: "Списать «{name}»: {qty}? Причина: {reason}. Отменить списание будет нельзя.",
  "confirm.yes": "Да, списать",
  "confirm.no": "Нет",
  done: "Списание №{number}: «{name}» — {qty}",
  "err.qty": "Введите количество больше нуля; для штучного товара — целое",
  "err.note": "Для этой причины нужен комментарий (от 3 символов)",
  "err.generic": "Не удалось списать. Обновите страницу и повторите",
  "recent.title": "Последние списания",
  "recent.empty": "Списаний пока не было",
  "recent.item": "№{number} · {date} · {who}",
} as const;

export type WriteOffKey = keyof typeof ru;

const uzLatn: Record<WriteOffKey, string> = {
  title: "Hisobdan chiqarish",
  hint: "Muddati o‘tgan, singan, o‘z ehtiyoji, o‘g‘irlik. Qoldiq darhol kamayadi, egaga Telegramda xabar boradi.",
  "scan.label": "Tovar shtrix-kodi yoki nomi",
  "scan.placeholder": "Tovarni skanerlang yoki nomini kiriting va Enter bosing",
  "scan.find": "Topish",
  "scan.notFound": "Tovar topilmadi: {code}",
  "scan.network": "Server bilan aloqa yo‘q. Qayta urining",
  stockNow: "Hozirgi qoldiq: {qty}",
  qty: "Qancha chiqariladi, {unit}",
  reason: "Sabab",
  note: "Izoh",
  noteRequired: "Izoh (majburiy, kamida 3 belgi)",
  "reason.EXPIRED": "Muddati o‘tgan",
  "reason.DAMAGED": "Singan yoki buzilgan",
  "reason.OWN_USE": "O‘z ehtiyoji",
  "reason.THEFT": "O‘g‘irlik",
  "reason.OTHER": "Boshqa",
  submit: "Hisobdan chiqarish",
  change: "Boshqa tovar",
  confirm: "«{name}»: {qty} hisobdan chiqarilsinmi? Sabab: {reason}. Bekor qilib bo‘lmaydi.",
  "confirm.yes": "Ha, chiqarish",
  "confirm.no": "Yo‘q",
  done: "Hisobdan chiqarish №{number}: «{name}» — {qty}",
  "err.qty": "Noldan katta miqdor kiriting; donali tovar uchun — butun son",
  "err.note": "Bu sabab uchun izoh kerak (kamida 3 belgi)",
  "err.generic": "Hisobdan chiqarib bo‘lmadi. Sahifani yangilab, qayta urining",
  "recent.title": "Oxirgi hisobdan chiqarishlar",
  "recent.empty": "Hozircha hisobdan chiqarish bo‘lmagan",
  "recent.item": "№{number} · {date} · {who}",
};

export const writeOffMessages: Record<Locale, Record<WriteOffKey, string>> = { ru, "uz-Latn": uzLatn };

export function writeOffTranslate(locale: Locale, key: WriteOffKey, vars?: Record<string, string | number>): string {
  const template = writeOffMessages[locale][key];
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (_, name: string) => (name in vars ? String(vars[name]) : `{${name}}`));
}
