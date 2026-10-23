import type { Locale } from "./config";

// Тексты страницы «Принтер» (печать чека без окна и денежный ящик). Отдельный файл, как у других разделов кабинета.
const ru = {
  "title": "Принтер чеков",
  "intro": "Прямая печать отправляет чек на принтер без окна печати и умеет открывать денежный ящик. Пока она выключена, касса печатает через браузер, как раньше. Настройки задаются в файле .env на компьютере магазина и применяются после перезапуска программы.",
  "status": "Состояние",
  "mode": "Режим",
  "mode.off": "Выключено (печать через браузер)",
  "mode.windows": "Через принтер Windows (USB)",
  "mode.network": "По сети",
  "target": "Принтер",
  "codepage": "Кодировка кириллицы",
  "drawer": "Открывать ящик после наличной продажи",
  "drawer.on": "Да",
  "drawer.off": "Нет",
  "problem": "Ошибка в настройках: {problem}",
  "width": "Ширина ленты",
  "width.58": "58 мм",
  "width.80": "80 мм",
  "test": "Тестовая печать",
  "testHint": "Печатает короткий чек со всеми буквами: так видно, правильно ли выбрана кодировка и ширина.",
  "drawerButton": "Открыть ящик",
  "sent": "Отправлено на принтер",
  "err.off": "Прямая печать выключена. Включите её в .env (см. подсказку ниже) и перезапустите программу.",
  "err.failed": "Принтер не ответил: {detail}",
  "err.forbidden": "Нет прав на это действие",
  "err.generic": "Не удалось выполнить действие",
  "err.network": "Нет связи с программой, попробуйте ещё раз",
  "setup": "Как включить",
  "setup.windows": "USB-принтер: установите драйвер Xprinter, в .env укажите PRINTER_MODE=windows и PRINTER_NAME=имя принтера как в Windows («Принтеры и сканеры»).",
  "setup.network": "Сетевой принтер: PRINTER_MODE=network, PRINTER_HOST=адрес принтера (например 192.168.1.50), PRINTER_PORT=9100.",
  "setup.extra": "Дополнительно: PRINTER_CODEPAGE=866 (или 1251, если вместо букв иероглифы), PRINTER_DRAWER=on — открывать ящик после наличной продажи.",
  "setup.note": "Если принтер не отвечает, чек напечатается через браузер: продажа не пострадает.",
} as const;

export type PrinterKey = keyof typeof ru;

const uzLatn: Record<PrinterKey, string> = {
  "title": "Chek printeri",
  "intro": "To‘g‘ridan-to‘g‘ri chop etish chekni chop etish oynasiz printerga yuboradi va pul qutisini ocha oladi. U o‘chiq bo‘lsa, kassa avvalgidek brauzer orqali chop etadi. Sozlamalar do‘kon kompyuteridagi .env faylida beriladi va dastur qayta ishga tushgach amal qiladi.",
  "status": "Holat",
  "mode": "Rejim",
  "mode.off": "O‘chiq (brauzer orqali chop etish)",
  "mode.windows": "Windows printeri orqali (USB)",
  "mode.network": "Tarmoq orqali",
  "target": "Printer",
  "codepage": "Kirill kodlashi",
  "drawer": "Naqd savdodan keyin qutini ochish",
  "drawer.on": "Ha",
  "drawer.off": "Yo‘q",
  "problem": "Sozlamalarda xato: {problem}",
  "width": "Lenta kengligi",
  "width.58": "58 mm",
  "width.80": "80 mm",
  "test": "Sinov chop etish",
  "testHint": "Barcha harflar bilan qisqa chek chop etadi: kodlash va kenglik to‘g‘ri tanlanganini ko‘rsatadi.",
  "drawerButton": "Qutini ochish",
  "sent": "Printerga yuborildi",
  "err.off": "To‘g‘ridan-to‘g‘ri chop etish o‘chiq. Uni .env da yoqing (pastdagi maslahat) va dasturni qayta ishga tushiring.",
  "err.failed": "Printer javob bermadi: {detail}",
  "err.forbidden": "Bu amal uchun ruxsat yo‘q",
  "err.generic": "Amalni bajarib bo‘lmadi",
  "err.network": "Dastur bilan aloqa yo‘q, yana urinib ko‘ring",
  "setup": "Qanday yoqiladi",
  "setup.windows": "USB printer: Xprinter drayverini o‘rnating, .env da PRINTER_MODE=windows va PRINTER_NAME=printer nomi (Windows «Printerlar va skanerlar»dagidek) ni yozing.",
  "setup.network": "Tarmoq printeri: PRINTER_MODE=network, PRINTER_HOST=printer manzili (masalan 192.168.1.50), PRINTER_PORT=9100.",
  "setup.extra": "Qo‘shimcha: PRINTER_CODEPAGE=866 (harflar o‘rniga belgilar chiqsa 1251), PRINTER_DRAWER=on — naqd savdodan keyin qutini ochish.",
  "setup.note": "Printer javob bermasa, chek brauzer orqali chop etiladi: savdoga zarar yetmaydi.",
};

export const printerMessages: Record<Locale, Record<PrinterKey, string>> = { ru, "uz-Latn": uzLatn };

export function printerTranslate(locale: Locale, key: PrinterKey, vars?: Record<string, string | number>): string {
  const template = printerMessages[locale][key];
  return vars ? template.replace(/\{(\w+)\}/g, (_, name: string) => String(vars[name] ?? `{${name}}`)) : template;
}
