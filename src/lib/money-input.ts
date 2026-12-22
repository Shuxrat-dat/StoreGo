import { groupThousands } from "./format";

// Ввод суммы с разделением разрядов пробелами: пока набирают 1250000, в поле видно "1 250 000", а наружу уходит чистое "1250000".
// Чистая логика без React — покрыта тестами. Копейки: одна запятая или точка, не больше `decimals` знаков.

// Из того, что набрано или вставлено ("18 000,5", "1 250 000"), — чистое число "18000.5". Лишние символы отбрасываются.
export function cleanMoneyInput(text: string, decimals: number): string {
  let int = "";
  let frac = "";
  let hasSeparator = false;
  for (const ch of text) {
    if (ch >= "0" && ch <= "9") {
      if (hasSeparator) {
        if (frac.length < decimals) frac += ch;
      } else if (int.length < 12) {
        int += ch;
      }
    } else if ((ch === "," || ch === ".") && decimals > 0 && !hasSeparator) {
      hasSeparator = true;
    }
  }
  int = int.replace(/^0+(?=\d)/, "");
  return hasSeparator ? `${int || "0"}.${frac}` : int;
}

// Для показа в поле: разряды через обычный пробел, десятичный знак — запятая (как в остальном интерфейсе).
export function formatMoneyInput(raw: string): string {
  const [int, frac] = raw.split(".");
  const grouped = groupThousands(int, " ");
  return frac === undefined ? grouped : `${grouped},${frac}`;
}

const isSignificant = (ch: string) => (ch >= "0" && ch <= "9") || ch === "," || ch === ".";

// Сколько «значащих» символов (цифры и десятичный знак) до курсора: пробелы-разделители не считаются.
export function countSignificant(text: string): number {
  let n = 0;
  for (const ch of text) if (isSignificant(ch)) n++;
  return n;
}

// Позиция курсора в отформатированной строке после N-го значащего символа.
export function caretFor(display: string, count: number): number {
  if (count <= 0) return 0;
  let seen = 0;
  for (let i = 0; i < display.length; i++) {
    if (isSignificant(display[i])) {
      seen++;
      if (seen === count) return i + 1;
    }
  }
  return display.length;
}

export const removeSignificantAt = (raw: string, index: number): string => (index < 0 || index >= raw.length ? raw : raw.slice(0, index) + raw.slice(index + 1));
