import type { Locale } from "./config";

// Тексты мастера проверки сканера (E2, D71). Отдельный файл, как у других разделов кабинета.
const ru = {
  "title": "Сканер штрихкодов",
  "back": "Оборудование",
  "intro": "Сканер для программы — клавиатура: он очень быстро «печатает» код и заканчивает его клавишей Enter или Tab. Отсканируйте три разных товара подряд: страница покажет, примет ли такой скан касса, и подскажет, что поменять в сканере.",
  "notVerified": "Не проверено на вашем сканере YesPOS-H2210: результаты ниже — по тому, что он пришлёт.",
  "prompt": "Отсканируйте любой товар",
  "prompt.hint": "Нажимать ничего не нужно: страница сама ловит скан. Не кликайте в поля ввода.",
  "latest": "Последний скан",
  "code": "Код",
  "length": "Знаков: {n}",
  "ending": "Завершение",
  "ending.Enter": "Enter",
  "ending.Tab": "Tab",
  "ending.none": "нет",
  "history": "Журнал сканов",
  "empty": "Пока ни одного скана",
  "clear": "Очистить",
  "verdict.pending": "Нужно три скана подряд (сейчас {count})",
  "verdict.ok": "Сканер настроен правильно: касса примет такие сканы.",
  "verdict.warn": "Касса примет скан, но есть замечание: см. «Последний скан».",
  "verdict.error": "Касса не примет такой скан: исправьте настройки сканера по подсказкам ниже.",
  "f.terminatorOk": "Завершение — {key}: касса поймёт, что код закончился.",
  "f.noTerminator": "Сканер не отправил Enter или Tab после кода. Включите суффикс Enter (или Tab) по инструкции сканера, иначе касса не узнает, что код закончился.",
  "f.fast": "Скорость нормальная: в среднем {avg} мс между знаками, не больше {max} мс.",
  "f.slow": "Слишком медленно: пауза {max} мс при допустимых {limit} мс. Похоже на ручной ввод или медленный режим Bluetooth: касса разорвёт такой скан.",
  "f.tooShort": "Код короче {min} знаков: касса игнорирует такие вводы.",
  "f.layout": "В коде есть не латинские буквы или цифры: сканер печатает в другой раскладке. Переключите Windows на английскую раскладку или настройте сканер на английский (US) вывод.",
  "f.formatEan": "Стандартный штрихкод из {length} цифр, контрольная цифра верна.",
  "f.formatEanBad": "Код из {length} цифр, но контрольная цифра не сходится: возможно, считан плохо или код нестандартный. Отсканируйте ещё раз.",
  "f.formatOther": "Код из {length} знаков (не EAN): подойдёт, если так заведён товар.",
  "f.weightLabel": "Похоже на весовую этикетку (EAN-13 с цифрой 2 в начале): разбор весовых кодов настраивается отдельно в разделе «Весы» (готовится).",
  "setup": "Если не получается",
  "setup.hid": "Сканер должен работать в режиме «USB-клавиатура» (HID). Режим меняется штрихкодами из инструкции к сканеру.",
  "setup.suffix": "Включите завершение кода клавишей Enter (или Tab).",
  "setup.layout": "Раскладка — английская: иначе вместо цифр могут прийти буквы или другие знаки.",
  "setup.notepad": "Проверка вне программы: откройте Блокнот и отсканируйте товар — цифры кода должны напечататься, и курсор уйти на новую строку.",
} as const;

export type ScannerKey = keyof typeof ru;

const uzLatn: Record<ScannerKey, string> = {
  "title": "Shtrixkod skaneri",
  "back": "Uskunalar",
  "intro": "Dastur uchun skaner — klaviatura: u kodni juda tez «yozadi» va Enter yoki Tab tugmasi bilan tugatadi. Ketma-ket uchta turli tovarni skanerlang: sahifa kassa bunday skanni qabul qilishini ko‘rsatadi va skanerda nimani o‘zgartirishni aytadi.",
  "notVerified": "YesPOS-H2210 skaneringizda tekshirilmagan: quyidagi natijalar u yuborgan ma’lumot bo‘yicha.",
  "prompt": "Istalgan tovarni skanerlang",
  "prompt.hint": "Hech narsani bosish shart emas: sahifa skanni o‘zi ushlaydi. Kiritish maydonlariga bosmang.",
  "latest": "Oxirgi skan",
  "code": "Kod",
  "length": "Belgilar: {n}",
  "ending": "Tugatish",
  "ending.Enter": "Enter",
  "ending.Tab": "Tab",
  "ending.none": "yo‘q",
  "history": "Skanlar jurnali",
  "empty": "Hozircha skanlar yo‘q",
  "clear": "Tozalash",
  "verdict.pending": "Ketma-ket uchta skan kerak (hozir {count})",
  "verdict.ok": "Skaner to‘g‘ri sozlangan: kassa bunday skanlarni qabul qiladi.",
  "verdict.warn": "Kassa skanni qabul qiladi, lekin izoh bor: «Oxirgi skan»ga qarang.",
  "verdict.error": "Kassa bunday skanni qabul qilmaydi: skaner sozlamalarini quyidagi maslahatlar bo‘yicha to‘g‘rilang.",
  "f.terminatorOk": "Tugatish — {key}: kassa kod tugaganini tushunadi.",
  "f.noTerminator": "Skaner koddan keyin Enter yoki Tab yubormadi. Skaner yo‘riqnomasi bo‘yicha Enter (yoki Tab) qo‘shimchasini yoqing, aks holda kassa kod tugaganini bilmaydi.",
  "f.fast": "Tezlik normal: belgilar orasida o‘rtacha {avg} ms, eng ko‘pi {max} ms.",
  "f.slow": "Juda sekin: pauza {max} ms, ruxsat etilgani {limit} ms. Qo‘lda kiritish yoki sekin Bluetooth rejimiga o‘xshaydi: kassa bunday skanni uzib qo‘yadi.",
  "f.tooShort": "Kod {min} belgidan qisqa: kassa bunday kiritishlarni e’tiborsiz qoldiradi.",
  "f.layout": "Kodda lotin bo‘lmagan harflar yoki raqamlar bor: skaner boshqa tartibda yozyapti. Windows’ni inglizcha tartibga o‘tkazing yoki skanerni inglizcha (US) chiqishga sozlang.",
  "f.formatEan": "{length} raqamli standart shtrixkod, nazorat raqami to‘g‘ri.",
  "f.formatEanBad": "{length} raqamli kod, lekin nazorat raqami mos kelmaydi: yomon o‘qilgan yoki nostandart kod bo‘lishi mumkin. Yana skanerlang.",
  "f.formatOther": "{length} belgili kod (EAN emas): tovar shunday kiritilgan bo‘lsa mos keladi.",
  "f.weightLabel": "Tarozi yorlig‘iga o‘xshaydi (boshida 2 raqami bor EAN-13): tarozi kodlarini o‘qish «Tarozi» bo‘limida alohida sozlanadi (tayyorlanmoqda).",
  "setup": "Agar chiqmasa",
  "setup.hid": "Skaner «USB-klaviatura» (HID) rejimida ishlashi kerak. Rejim skaner yo‘riqnomasidagi shtrixkodlar bilan o‘zgartiriladi.",
  "setup.suffix": "Kodni Enter (yoki Tab) tugmasi bilan tugatishni yoqing.",
  "setup.layout": "Tartib — inglizcha: aks holda raqamlar o‘rniga harflar yoki boshqa belgilar kelishi mumkin.",
  "setup.notepad": "Dasturdan tashqarida tekshirish: Bloknotni oching va tovarni skanerlang — kod raqamlari yozilishi va kursor yangi qatorga o‘tishi kerak.",
};

export const scannerMessages: Record<Locale, Record<ScannerKey, string>> = { ru, "uz-Latn": uzLatn };

export function scannerTranslate(locale: Locale, key: ScannerKey, vars?: Record<string, string | number>): string {
  const template = scannerMessages[locale][key];
  return vars ? template.replace(/\{(\w+)\}/g, (_, name: string) => String(vars[name] ?? `{${name}}`)) : template;
}
