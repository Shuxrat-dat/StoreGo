import type { Locale } from "./config";

// Тексты страницы «Подготовка весовых товаров»: категории и номера PLU пачкой. Перевод на узбекский мой — проверить носителю.
const ru = {
  "title": "Весовые товары: категории и PLU",
  "back": "Весы",
  "intro": "Сначала категории, потом номера на весах. Ничего не записывается, пока вы не нажмёте кнопку «Записать».",
  "cat.title": "1. Категории",
  "cat.hint": "Категория подобрана по названию. Красным отмечены товары, которые система не берётся угадывать: выберите категорию сами или оставьте пустой.",
  "cat.none": "— без категории —",
  "cat.new": "Новая категория",
  "cat.add": "Добавить в список",
  "cat.apply": "Записать категории ({n})",
  "cat.nothing": "Нечего записывать.",
  "cat.undecided": "Нужно решить вам: {n}",
  "plu.title": "2. Номера на весах (PLU)",
  "plu.hint": "Каждой категории — свой диапазон, внутри по алфавиту. Уже назначенные номера не меняются, 9999 (тест) не занимается. Предел 9999 не подтверждён документацией весов: проверить.",
  "plu.start": "Первый номер",
  "plu.size": "Номеров на категорию",
  "plu.product": "Товар",
  "plu.category": "Категория",
  "plu.number": "PLU",
  "plu.price": "Цена за кг",
  "plu.kept": "уже назначен",
  "plu.noRoom": "нет места в диапазоне",
  "plu.apply": "Записать PLU ({n})",
  "done.cat": "Категории записаны: изменено {updated}, создано новых {created}.",
  "done.plu": "PLU записаны: назначено {assigned}, пропущено {skipped}.",
  "e.generic": "Не удалось записать. Попробуйте ещё раз.",
  "e.taken": "Один из номеров уже занят другим товаром. Обновите страницу.",
  "e.forbidden": "Нет прав.",
};
export type WeighedSetupKey = keyof typeof ru;

const uzLatn: Record<WeighedSetupKey, string> = {
  "title": "Tarozi tovarlari: toifalar va PLU",
  "back": "Tarozi",
  "intro": "Avval toifalar, keyin tarozidagi raqamlar. «Yozish» tugmasini bosmaguncha hech narsa yozilmaydi.",
  "cat.title": "1. Toifalar",
  "cat.hint": "Toifa nomiga qarab tanlandi. Qizil rang bilan tizim taxmin qilmaydigan tovarlar belgilangan: toifani o‘zingiz tanlang yoki bo‘sh qoldiring.",
  "cat.none": "— toifasiz —",
  "cat.new": "Yangi toifa",
  "cat.add": "Ro‘yxatga qo‘shish",
  "cat.apply": "Toifalarni yozish ({n})",
  "cat.nothing": "Yozadigan narsa yo‘q.",
  "cat.undecided": "Siz hal qilishingiz kerak: {n}",
  "plu.title": "2. Tarozidagi raqamlar (PLU)",
  "plu.hint": "Har bir toifaga o‘z oralig‘i, ichida alifbo tartibida. Berilgan raqamlar o‘zgarmaydi, 9999 (sinov) band qilinmaydi. 9999 chegarasi tarozi hujjatida tasdiqlanmagan: tekshirish kerak.",
  "plu.start": "Birinchi raqam",
  "plu.size": "Toifaga raqamlar soni",
  "plu.product": "Tovar",
  "plu.category": "Toifa",
  "plu.number": "PLU",
  "plu.price": "1 kg narxi",
  "plu.kept": "allaqachon berilgan",
  "plu.noRoom": "oralig‘da joy yo‘q",
  "plu.apply": "PLU ni yozish ({n})",
  "done.cat": "Toifalar yozildi: o‘zgartirildi {updated}, yangi yaratildi {created}.",
  "done.plu": "PLU yozildi: berildi {assigned}, o‘tkazib yuborildi {skipped}.",
  "e.generic": "Yozib bo‘lmadi. Qayta urinib ko‘ring.",
  "e.taken": "Raqamlardan biri boshqa tovarda band. Sahifani yangilang.",
  "e.forbidden": "Ruxsat yo‘q.",
};

export const weighedSetupMessages: Record<Locale, Record<WeighedSetupKey, string>> = { ru, "uz-Latn": uzLatn };

export function weighedSetupTranslate(locale: Locale, key: WeighedSetupKey, vars?: Record<string, string | number>): string {
  const text = weighedSetupMessages[locale][key];
  return vars ? text.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? "")) : text;
}
