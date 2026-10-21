import { Prisma } from "@/generated/prisma/client";
import {
  addToCart,
  changeQty,
  formatQty,
  lineSom,
  money,
  parseQty,
  parseSom,
  qtyToApi,
  stockText,
} from "@/components/kassa/cart";
import { lineTotal } from "@/modules/sales/service";

describe("корзина кассы: расчёт совпадает с сервером", () => {
  const cases: [string, number][] = [
    ["16000.00", 1500],
    ["8500.00", 333],
    ["42000.00", 350],
    ["5000.00", 3000],
    ["12900000.00", 2000],
    ["1250.50", 1000],
    ["999.99", 1],
  ];
  it.each(cases)("цена %s × %i/1000", (price, qtyMilli) => {
    const server = lineTotal(new Prisma.Decimal(qtyToApi(qtyMilli)), new Prisma.Decimal(price));
    expect(lineSom(price, qtyMilli).toString()).toBe(server.toFixed(0));
  });

  it("большие суммы без потери точности", () => {
    // 12 900 000 сум × 10 000 шт = 129 000 000 000 сум (за пределами точности float в тийинах×тысячных).
    expect(lineSom("12900000.00", 10_000_000).toString()).toBe("129000000000");
  });
});

describe("количество", () => {
  it("разбор ввода кассира", () => {
    expect(parseQty("1,5", true)).toBe(1500);
    expect(parseQty("0.125", true)).toBe(125);
    expect(parseQty("2", false)).toBe(2000);
    expect(parseQty("1,5", false)).toBeNull();
    expect(parseQty("0", true)).toBeNull();
    expect(parseQty("abc", true)).toBeNull();
    expect(parseQty("1.2345", true)).toBeNull();
  });

  it("формат для API и для экрана", () => {
    expect(qtyToApi(1500)).toBe("1.500");
    expect(qtyToApi(2000)).toBe("2.000");
    expect(formatQty(1500)).toBe("1,5");
    expect(formatQty(2000)).toBe("2");
    expect(stockText("12.500")).toBe("12,5");
    expect(stockText("-2.000")).toBe("−2");
  });

  it("добавление и изменение количества", () => {
    let lines = addToCart([], "a");
    lines = addToCart(lines, "a");
    expect(lines).toEqual([{ productId: "a", qtyMilli: 2000 }]);
    lines = changeQty(lines, "a", -5000, 1000);
    expect(lines[0].qtyMilli).toBe(1000);
  });
});

describe("суммы", () => {
  it("ввод «Принято» и формат", () => {
    expect(parseSom("100 000")).toBe(BigInt(100000));
    expect(parseSom("12.5")).toBeNull();
    expect(money(BigInt(98000))).toBe("98 000");
  });
});
