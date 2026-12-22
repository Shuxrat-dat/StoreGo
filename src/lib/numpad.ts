// Цифровая панель кассы (для сенсорного экрана): чистая логика набора числа без React. Значение хранится «сырым» — "1250" или "1.25",
// форматирование для показа (разряды, запятая) делает вызывающий.
export type PadKey = "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "." | "back" | "clear";

export type PadOptions = {
  // Знаков после запятой; 0 — целое число (деньги в сумах, штучный товар).
  decimals: number;
  // Не больше цифр в целой части.
  maxInt: number;
};

export function applyPadKey(value: string, key: PadKey, { decimals, maxInt }: PadOptions): string {
  if (key === "clear") return "";
  if (key === "back") return value.slice(0, -1);
  if (key === ".") {
    if (decimals <= 0 || value.includes(".")) return value;
    return `${value || "0"}.`;
  }
  const [int, frac] = value.split(".");
  if (frac !== undefined) return frac.length < decimals ? `${value}${key}` : value;
  if (int.length >= maxInt) return value;
  // Без ведущих нулей: после "0" цифра заменяет ноль, второй ноль подряд не добавляется.
  if (int === "0") return key === "0" ? value : key;
  return `${int}${key}`;
}

// Результат набора для приложения: незавершённая запятая в конце ("1.") отбрасывается.
export const finishPadValue = (value: string): string => value.replace(/\.$/, "");
