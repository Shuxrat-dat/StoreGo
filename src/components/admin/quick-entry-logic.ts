import { hasValidCheckDigit } from "@/components/scanner/scan-analysis";

// Логика быстрого ввода в общий справочник (B1c, админка продукта). Чистые функции без React и сети: покрыты тестами.
const BARCODE_RE = /^[0-9A-Za-z-]{4,32}$/;

export const isValidBarcode = (code: string): boolean => BARCODE_RE.test(code.trim());

// Предупреждение (не запрет): у кодов EAN-8, UPC-A и EAN-13 последняя цифра контрольная; неверная обычно значит ошибку при вводе
// или скане. У мелких производителей бывают коды с ошибкой, поэтому запись всё равно можно сохранить.
export function barcodeWarning(code: string): "badCheckDigit" | null {
  const c = code.trim();
  if (/^\d+$/.test(c) && [8, 12, 13].includes(c.length) && !hasValidCheckDigit(c)) return "badCheckDigit";
  return null;
}

export const normalizeName = (typed: string): string => typed.replace(/\s+/g, " ").trim();

// Серия оттенков: общее начало («Лак Essie») + оттенок («04») = «Лак Essie 04». Не длиннее 200 знаков, как название записи.
export const joinSeries = (prefix: string, shade: string): string => normalizeName(`${normalizeName(prefix)} ${normalizeName(shade)}`).slice(0, 200).trim();

// Категория: если такая уже есть (без учёта регистра и лишних пробелов), берём её написание, чтобы не плодить «Вода», «вода», «Воды».
// Новая категория получает заглавную первую букву, остальное остаётся как введено.
export function normalizeCategory(typed: string, existing: readonly string[]): string {
  const cleaned = normalizeName(typed);
  if (!cleaned) return "";
  const match = existing.find((c) => normalizeName(c).toLowerCase() === cleaned.toLowerCase());
  if (match) return match;
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

// Ключ дня для счётчика «добавлено сегодня» (локальная дата браузера).
export function dayKey(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

// Точное совпадение штрихкода среди найденных записей: поиск в API идёт по подстроке, а нужна запись именно с этим кодом.
export function findExact<T extends { barcode: string }>(items: readonly T[], code: string): T | undefined {
  const c = code.trim().toLowerCase();
  return items.find((i) => i.barcode.toLowerCase() === c);
}
