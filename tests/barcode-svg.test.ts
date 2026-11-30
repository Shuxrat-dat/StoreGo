import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CODE128_PATTERNS, barRuns, code128Values, ean13CheckDigit, encodeBarcode, isEan13 } from "@/lib/barcode-svg";

// Штрихкод на этикетке (E4). Кроме проверки таблиц — «скан» нарисованного кода настоящим декодером zxing
// (тот же, что у сканера в браузере, пакет barcode-detector): код должен читаться так же, как напечатан.

type ZxingReader = typeof import("zxing-wasm/reader");
let zxing: ZxingReader;

beforeAll(async () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- CommonJS-сборка декодера: ESM-версия в Jest без флагов не грузится
  zxing = require("zxing-wasm/reader") as ZxingReader;
  const wasm = readFileSync(join(process.cwd(), "node_modules/zxing-wasm/dist/reader/zxing_reader.wasm"));
  await zxing.prepareZXingModule({ overrides: { wasmBinary: wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength) as ArrayBuffer }, fireImmediately: true });
});

// Растровая картинка штрихкода: 3 пикселя на модуль, высота 60, белые тихие зоны.
function render(code: string) {
  const { modules, quiet } = encodeBarcode(code);
  const scale = 3;
  const height = 60;
  const width = (modules.length + quiet * 2) * scale;
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  modules.forEach((on, i) => {
    if (!on) return;
    for (let y = 0; y < height; y++) {
      for (let dx = 0; dx < scale; dx++) {
        const p = (y * width + (quiet + i) * scale + dx) * 4;
        data[p] = data[p + 1] = data[p + 2] = 0;
      }
    }
  });
  return { data, width, height, colorSpace: "srgb" } as unknown as ImageData;
}

async function scan(code: string) {
  const results = await zxing.readBarcodes(render(code), { formats: ["EAN-13", "Code128"], tryHarder: true });
  return results.map((r) => ({ text: r.text, format: r.format }));
}

describe("barcode-svg", () => {
  test("таблица Code 128: каждый символ 11 модулей, стоп 13", () => {
    expect(CODE128_PATTERNS).toHaveLength(107);
    CODE128_PATTERNS.forEach((p, i) => {
      const sum = p.split("").reduce((a, w) => a + Number(w), 0);
      expect(sum).toBe(i === 106 ? 13 : 11);
    });
  });

  test("контрольная цифра EAN-13", () => {
    expect(ean13CheckDigit("460123456789")).toBe("3");
    expect(isEan13("4601234567893")).toBe(true);
    expect(isEan13("4601234567895")).toBe(false);
    expect(isEan13("12345678")).toBe(false);
  });

  test("EAN-13: 95 модулей, начало и конец 101", () => {
    const { kind, modules } = encodeBarcode("4601234567893");
    expect(kind).toBe("ean13");
    expect(modules).toHaveLength(95);
    const bits = modules.map((m) => (m ? "1" : "0")).join("");
    expect(bits.startsWith("101")).toBe(true);
    expect(bits.endsWith("101")).toBe(true);
    expect(bits.slice(45, 50)).toBe("01010");
  });

  test("Code 128: набор C для чётного числа цифр, B для остального, контрольный символ", () => {
    expect(code128Values("1234")).toEqual([105, 12, 34, (105 + 12 * 1 + 34 * 2) % 103, 106]);
    expect(code128Values("AB-1")[0]).toBe(104);
    expect(encodeBarcode("12345678").kind).toBe("code128");
    expect(() => code128Values("кир")).toThrow();
  });

  test("полосы склеивают соседние модули", () => {
    expect(barRuns([true, true, false, true, false, false, true])).toEqual([[0, 2], [3, 1], [6, 1]]);
  });

  test.each([
    ["4601234567893", "EAN13"],
    ["2990000123459", "EAN13"],
    ["12345678", "Code128"],
    ["123", "Code128"],
    ["ABC-123", "Code128"],
    ["sku-77", "Code128"],
  ])("декодер читает %s", async (code, format) => {
    const read = await scan(code);
    expect(read).toEqual([{ text: code, format }]);
  });
});
