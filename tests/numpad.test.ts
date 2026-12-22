import { applyPadKey, finishPadValue, type PadKey } from "@/lib/numpad";

const money = { decimals: 0, maxInt: 12 };
const qty = { decimals: 3, maxInt: 7 };
const type = (keys: PadKey[], opts = money, start = "") => keys.reduce((v, k) => applyPadKey(v, k, opts), start);

describe("цифровая панель кассы: набор числа", () => {
  it("цифры дописываются, ведущих нулей нет", () => {
    expect(type(["1", "3", "7", "0", "0", "0"])).toBe("137000");
    expect(type(["0", "0", "5"])).toBe("5");
    expect(type(["0", "0"])).toBe("0");
  });

  it("стереть убирает последний знак, очистить — всё", () => {
    expect(type(["1", "2", "3", "back"])).toBe("12");
    expect(type(["back"])).toBe("");
    expect(type(["1", "2", "clear"])).toBe("");
  });

  it("деньги в сумах целые: запятая не добавляется; длина ограничена", () => {
    expect(type(["1", ".", "5"])).toBe("15");
    expect(type(Array(15).fill("9") as PadKey[])).toBe("9".repeat(12));
  });

  it("количество: одна запятая, до 3 знаков после неё, до 7 цифр целой части", () => {
    expect(type([".", "5"], qty)).toBe("0.5");
    expect(type(["1", ".", "2", "5", "0", "9"], qty)).toBe("1.250");
    expect(type(["1", ".", "2", "."], qty)).toBe("1.2");
    expect(type(Array(9).fill("1") as PadKey[], qty)).toBe("1111111");
    expect(type(["1", ".", "back", "back"], qty)).toBe("");
  });

  it("штучное количество: целое, запятой нет", () => {
    expect(type(["1", ".", "5"], { decimals: 0, maxInt: 7 })).toBe("15");
  });

  it("незавершённая запятая в конце отбрасывается", () => {
    expect(finishPadValue("2.")).toBe("2");
    expect(finishPadValue("2.5")).toBe("2.5");
    expect(finishPadValue("")).toBe("");
  });
});
