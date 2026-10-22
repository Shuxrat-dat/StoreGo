import type { Locale } from "./config";

// Тексты прихода со сканером и окна быстрого создания товара. Отдельный файл, чтобы не пересекаться с messages.ts.
const ru = {
  "scan.label": "Штрихкод или название",
  "scan.placeholder": "Отсканируйте штрихкод или начните вводить название",
  "scan.hint": "Сканер вводит код и нажимает Enter. Неизвестный код предложит создать товар",
  "scan.empty": "Отсканируйте товар или найдите его по названию",
  "scan.added": "Добавлено: {name}",
  "scan.notFound": "Товар «{code}» не найден. Создать его может владелец или администратор",
  "scan.create": "Создать товар «{name}»",
  "scan.network": "Нет связи с сервером. Повторите скан",
  "scan.searching": "Ищу…",
  "quick.title": "Новый товар",
  "quick.name": "Название",
  "quick.category": "Категория",
  "quick.categoryNone": "Без категории",
  "quick.unit": "Единица",
  "quick.weighed": "Весовой товар",
  "quick.price": "Цена продажи",
  "quick.minStock": "Минимальный остаток",
  "quick.barcode": "Штрихкод",
  "quick.barcodeHint": "Отсканируйте код или введите вручную (можно оставить пустым)",
  "quick.create": "Создать",
  "quick.cancel": "Отмена",
  "quick.error.name": "Укажите название",
  "quick.error.price": "Цена: число не меньше нуля, до двух знаков после запятой",
  "quick.error.minStock": "Минимальный остаток: число не меньше нуля",
  "quick.error.barcode": "Штрихкод: от 4 до 32 символов — цифры, латинские буквы или дефис",
  "quick.error.weighedUnit": "Весовой товар нужен с дробной единицей (кг, л)",
  "quick.error.taken": "Этот штрихкод уже есть у другого товара",
  "quick.error.forbidden": "Создавать товары могут владелец и администратор",
  "quick.error.network": "Нет связи с сервером. Повторите",
  "quick.error.generic": "Не удалось создать товар",
} as const;

export type QuickAddKey = keyof typeof ru;

const uzLatn: Record<QuickAddKey, string> = {
  "scan.label": "Shtrixkod yoki nom",
  "scan.placeholder": "Shtrixkodni skanerlang yoki nomini yozing",
  "scan.hint": "Skaner kodni kiritib Enter bosadi. Noma’lum kod tovar yaratishni taklif qiladi",
  "scan.empty": "Tovarni skanerlang yoki nomi bo‘yicha toping",
  "scan.added": "Qo‘shildi: {name}",
  "scan.notFound": "«{code}» tovari topilmadi. Uni ega yoki administrator yarata oladi",
  "scan.create": "«{name}» tovarini yaratish",
  "scan.network": "Server bilan aloqa yo‘q. Skanerni qayta bajaring",
  "scan.searching": "Qidirilmoqda…",
  "quick.title": "Yangi tovar",
  "quick.name": "Nomi",
  "quick.category": "Toifa",
  "quick.categoryNone": "Toifasiz",
  "quick.unit": "Birlik",
  "quick.weighed": "Tarozida tortiladigan tovar",
  "quick.price": "Sotuv narxi",
  "quick.minStock": "Minimal qoldiq",
  "quick.barcode": "Shtrixkod",
  "quick.barcodeHint": "Kodni skanerlang yoki qo‘lda kiriting (bo‘sh qoldirish mumkin)",
  "quick.create": "Yaratish",
  "quick.cancel": "Bekor qilish",
  "quick.error.name": "Nomini kiriting",
  "quick.error.price": "Narx: noldan kam bo‘lmagan son, kasr qismida ikki belgigacha",
  "quick.error.minStock": "Minimal qoldiq: noldan kam bo‘lmagan son",
  "quick.error.barcode": "Shtrixkod: 4 dan 32 gacha belgi — raqamlar, lotin harflari yoki chiziqcha",
  "quick.error.weighedUnit": "Tarozida tortiladigan tovar kasr birlikda bo‘lishi kerak (kg, l)",
  "quick.error.taken": "Bu shtrixkod boshqa tovarda bor",
  "quick.error.forbidden": "Tovarni ega va administrator yarata oladi",
  "quick.error.network": "Server bilan aloqa yo‘q. Qayta urining",
  "quick.error.generic": "Tovarni yaratib bo‘lmadi",
};

export const quickaddMessages: Record<Locale, Record<QuickAddKey, string>> = { ru, "uz-Latn": uzLatn };

export function quickaddTranslate(locale: Locale, key: QuickAddKey, vars?: Record<string, string | number>): string {
  const template = quickaddMessages[locale][key];
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (_, name: string) => (name in vars ? String(vars[name]) : `{${name}}`));
}
