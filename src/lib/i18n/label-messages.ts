import type { Locale } from "./config";

// Тексты блока «Этикетки» в карточке товара (E4). Отдельный файл, как у других разделов кабинета.
const ru = {
  "title": "Этикетки",
  "intro": "Этикетка на товар: название магазина и товара, цена, штрихкод и PLU для весов. Печатается на принтер этикеток через окно печати браузера.",
  "noBarcode": "У товара нет штрихкода. Создайте его: штрихкод сохранится в товаре, и касса будет находить товар по скану этикетки.",
  "createBarcode": "Создать штрихкод",
  "creating": "Создаём…",
  "width": "Ширина этикетки",
  "width.mm": "{w} мм",
  "height": "Высота этикетки, мм",
  "height.error": "Высота от 15 до 150 мм",
  "copies": "Сколько напечатать",
  "copies.error": "От 1 до 500 этикеток",
  "print": "Печать этикеток",
  "preview": "Так будет выглядеть этикетка",
  "currency": "UZS",
  "currencyPerUnit": "UZS/{unit}",
  "driverHint": "В Windows в настройках принтера этикеток задайте размер бумаги {w} × {h} мм, затем в окне печати выберите этот принтер, поля «Нет», масштаб 100%.",
  "notVerified": "Не проверено на вашем принтере этикеток: перед большой партией напечатайте одну этикетку и проверьте сканером.",
  "e.generic": "Не получилось создать штрихкод. Попробуйте ещё раз или введите штрихкод в карточке товара.",
  "e.network": "Нет связи с сервером.",
  "e.forbidden": "Недостаточно прав.",
};

type LabelKey = keyof typeof ru;

const uzLatn: Record<LabelKey, string> = {
  "title": "Yorliqlar",
  "intro": "Tovar yorlig‘i: do‘kon va tovar nomi, narxi, shtrixkod va tarozi uchun PLU. Brauzerning chop etish oynasi orqali yorliq printeriga chiqariladi.",
  "noBarcode": "Tovarda shtrixkod yo‘q. Uni yarating: shtrixkod tovarda saqlanadi va kassa yorliqni skanerlaganda tovarni topadi.",
  "createBarcode": "Shtrixkod yaratish",
  "creating": "Yaratilmoqda…",
  "width": "Yorliq kengligi",
  "width.mm": "{w} mm",
  "height": "Yorliq balandligi, mm",
  "height.error": "Balandlik 15 dan 150 mm gacha",
  "copies": "Nechta chop etish",
  "copies.error": "1 dan 500 tagacha yorliq",
  "print": "Yorliqlarni chop etish",
  "preview": "Yorliq shunday ko‘rinadi",
  "currency": "UZS",
  "currencyPerUnit": "UZS/{unit}",
  "driverHint": "Windows’da yorliq printeri sozlamalarida qog‘oz o‘lchamini {w} × {h} mm qilib qo‘ying, so‘ng chop etish oynasida shu printerni tanlang, chekkalar «Yo‘q», masshtab 100%.",
  "notVerified": "Sizning yorliq printeringizda tekshirilmagan: katta partiyadan oldin bitta yorliq chop eting va skaner bilan tekshiring.",
  "e.generic": "Shtrixkod yaratib bo‘lmadi. Qayta urinib ko‘ring yoki shtrixkodni tovar kartochkasida kiriting.",
  "e.network": "Server bilan aloqa yo‘q.",
  "e.forbidden": "Huquq yetarli emas.",
};

export const labelMessages: Record<Locale, Record<LabelKey, string>> = { ru, "uz-Latn": uzLatn };

export function labelTranslate(locale: Locale, key: LabelKey, vars?: Record<string, string | number>): string {
  const template = labelMessages[locale][key];
  return vars ? template.replace(/\{(\w+)\}/g, (_, name: string) => String(vars[name] ?? `{${name}}`)) : template;
}

export type { LabelKey };
