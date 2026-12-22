import { Prisma } from "@/generated/prisma/client";
import {
  addToCart,
  changeQty,
  findByBarcode,
  lineKey,
  packageToPiece,
  removeLine,
  formatQty,
  lineSom,
  money,
  parseQty,
  parseSom,
  qtyToApi,
  stockText,
} from "@/components/kassa/cart";
import { checkQty } from "@/components/receipts/refund-math";
import { qtyUnitLabel } from "@/lib/receipt-line";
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

describe("упаковки на кассе (F1b)", () => {
  const pack = { id: "pk", name: "Пачка", qty: "76.000", salePrice: "150000.00", barcodes: ["PACK-76"] };
  const products = [
    { id: "a", barcodes: ["PIECE-A"], packages: [pack] },
    { id: "b", barcodes: ["PACK-76X"], packages: [] },
  ];

  it("скан находит штуку по штрихкоду товара и упаковку по её штрихкоду", () => {
    expect(findByBarcode(products, "PIECE-A")).toEqual({ product: products[0], pkg: null });
    expect(findByBarcode(products, "PACK-76")).toEqual({ product: products[0], pkg: pack });
    expect(findByBarcode(products, "NOPE")).toBeNull();
  });

  it("пачка и штука одного товара — разные строки корзины", () => {
    let cart = addToCart([], "a", 1000, "pk");
    cart = addToCart(cart, "a", 1000, "pk");
    cart = addToCart(cart, "a");
    expect(cart).toEqual([
      { productId: "a", packageId: "pk", qtyMilli: 2000 },
      { productId: "a", qtyMilli: 1000 },
    ]);
    expect(cart.map(lineKey)).toEqual(["a:pk", "a"]);
    expect(removeLine(cart, "a:pk")).toEqual([{ productId: "a", qtyMilli: 1000 }]);
  });

  it("«Поштучно» превращает одну пачку в одну штуку; последняя пачка исчезает из корзины", () => {
    const two = addToCart([], "a", 2000, "pk");
    const one = packageToPiece(two, "a:pk");
    expect(one).toEqual([
      { productId: "a", packageId: "pk", qtyMilli: 1000 },
      { productId: "a", qtyMilli: 1000 },
    ]);
    expect(packageToPiece(one, "a:pk")).toEqual([{ productId: "a", qtyMilli: 2000 }]);
    expect(packageToPiece(one, "a")).toBe(one);
  });

  it("подпись строки чека: штука — единица, упаковка — название и количество в ней", () => {
    const unit = (c: string) => (c === "pcs" ? "шт" : c);
    expect(qtyUnitLabel({ unitCode: "pcs" }, unit)).toBe("шт");
    expect(qtyUnitLabel({ unitCode: "pcs", packageName: "Пачка", unitQty: "76.000" }, unit)).toBe("Пачка (76 шт)");
    expect(qtyUnitLabel({ unitCode: "kg", packageName: "Мешок", unitQty: "25.500" }, unit)).toBe("Мешок (25,5 kg)");
  });

  it("возврат упаковки — только целыми упаковками, даже у дробной единицы", () => {
    const item = { saleItemId: "s", productId: "a", name: "Мука", unitCode: "kg", packageName: "Мешок", unitQty: "25.000", qty: "2.000", refundedQty: "0.000", remainingQty: "2.000", unitPrice: "250000.00", lineTotal: "500000.00", refundedAmount: "0.00", remainingAmount: "500000.00" };
    expect(checkQty("0,5", item)).toEqual({ ok: false });
    expect(checkQty("1", item)).toEqual({ ok: true, milli: BigInt(1000) });
  });
});
