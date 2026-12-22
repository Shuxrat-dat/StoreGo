import { hasValidCheckDigit } from "./weighted-barcode";

// Штрихкод для этикетки (E4): кодирование в полосы без сторонних библиотек.
// EAN-13 — для 13-значных кодов с верной контрольной цифрой (товары производителей и коды, созданные StoreGo);
// остальное (EAN-8, внутренние коды с буквами и дефисом) — Code 128. Результат — модули слева направо.

export type BarcodeKind = "ean13" | "code128";
export type EncodedBarcode = {
  kind: BarcodeKind;
  // Модули слева направо: true — чёрная полоса. Без тихих зон: их добавляет вёрстка.
  modules: boolean[];
  // Сколько модулей тихой зоны нужно слева и справа.
  quiet: number;
};

// --- EAN-13 ---
const EAN_L = ["0001101", "0011001", "0010011", "0111101", "0100011", "0110001", "0101111", "0111011", "0110111", "0001011"];
const invert = (s: string) => s.replace(/[01]/g, (c) => (c === "0" ? "1" : "0"));
const EAN_R = EAN_L.map(invert);
const EAN_G = EAN_R.map((s) => s.split("").reverse().join(""));
// Набор L/G для левой половины задаётся первой цифрой.
const EAN_PARITY = ["LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG", "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL"];

export function isEan13(code: string): boolean {
  return /^\d{13}$/.test(code) && hasValidCheckDigit(code);
}

export function ean13CheckDigit(first12: string): string {
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(first12[i]) * (i % 2 === 0 ? 1 : 3);
  return String((10 - (sum % 10)) % 10);
}

function encodeEan13(code: string): string {
  const digits = code.split("").map(Number);
  const parity = EAN_PARITY[digits[0]];
  let bits = "101";
  for (let i = 1; i <= 6; i++) bits += (parity[i - 1] === "L" ? EAN_L : EAN_G)[digits[i]];
  bits += "01010";
  for (let i = 7; i <= 12; i++) bits += EAN_R[digits[i]];
  return bits + "101";
}

// --- Code 128 ---
// Ширины «полоса, промежуток, …» для значений 0..105; 106 — стоп (13 модулей).
export const CODE128_PATTERNS = [
  "212222", "222122", "222221", "121223", "121322", "131222", "122213", "122312", "132212", "221213",
  "221312", "231212", "112232", "122132", "122231", "113222", "123122", "123221", "223211", "221132",
  "221231", "213212", "223112", "312131", "311222", "321122", "321221", "312212", "322112", "322211",
  "212123", "212321", "232121", "111323", "131123", "131321", "112313", "132113", "132311", "211313",
  "231113", "231311", "112133", "112331", "132131", "113123", "113321", "133121", "313121", "211331",
  "231131", "213113", "213311", "213131", "311123", "311321", "331121", "312113", "312311", "332111",
  "314111", "221411", "431111", "111224", "111422", "121124", "121421", "141122", "141221", "112214",
  "112412", "122114", "122411", "142112", "142211", "241211", "221114", "413111", "241112", "134111",
  "111242", "121142", "121241", "114212", "124112", "124211", "411212", "421112", "421211", "212141",
  "214121", "412121", "111143", "111341", "131141", "114113", "114311", "411113", "411311", "113141",
  "114131", "311141", "411131", "211412", "211214", "211232", "2331112",
];
const START_B = 104;
const START_C = 105;
const STOP = 106;

// Значения символов Code 128: только цифры чётной длины — набор C (пары цифр, полоса короче), иначе набор B (ASCII 32..126).
export function code128Values(code: string): number[] {
  if (/^(\d\d)+$/.test(code)) {
    const values = [START_C];
    for (let i = 0; i < code.length; i += 2) values.push(Number(code.slice(i, i + 2)));
    return withChecksum(values);
  }
  const values = [START_B];
  for (const ch of code) {
    const c = ch.charCodeAt(0);
    if (c < 32 || c > 126) throw new Error("Code 128 B: unsupported character");
    values.push(c - 32);
  }
  return withChecksum(values);
}

function withChecksum(values: number[]): number[] {
  const sum = values.reduce((acc, v, i) => acc + v * (i === 0 ? 1 : i), 0);
  return [...values, sum % 103, STOP];
}

function encodeCode128(code: string): string {
  let bits = "";
  for (const value of code128Values(code)) {
    CODE128_PATTERNS[value].split("").forEach((w, i) => {
      bits += (i % 2 === 0 ? "1" : "0").repeat(Number(w));
    });
  }
  return bits;
}

export function encodeBarcode(code: string): EncodedBarcode {
  if (isEan13(code)) return { kind: "ean13", modules: [...encodeEan13(code)].map((b) => b === "1"), quiet: 9 };
  return { kind: "code128", modules: [...encodeCode128(code)].map((b) => b === "1"), quiet: 10 };
}

// Полосы для SVG: [x, ширина] в модулях (соседние чёрные модули склеены в одну полосу).
export function barRuns(modules: boolean[]): [number, number][] {
  const runs: [number, number][] = [];
  let start = -1;
  modules.forEach((on, i) => {
    if (on && start < 0) start = i;
    if (!on && start >= 0) {
      runs.push([start, i - start]);
      start = -1;
    }
  });
  if (start >= 0) runs.push([start, modules.length - start]);
  return runs;
}
