import { Prisma } from "@/generated/prisma/client";
import {
  checkPayout,
  checkQty,
  defaultPayout,
  formatCents,
  formatMilli,
  lineRefundCents,
  parseCents,
  parseQtyMilli,
  payoutCaps,
  type RefundItemState,
} from "@/components/receipts/refund-math";
import { refundMessages } from "@/lib/i18n/refund-messages";
import { lineTotal } from "@/modules/sales/service";

const item = (over: Partial<RefundItemState> = {}): RefundItemState => ({
  saleItemId: "i1",
  productId: "p1",
  name: "Sut",
  unitCode: "pcs",
  qty: "3.000",
  refundedQty: "0.000",
  remainingQty: "3.000",
  unitPrice: "5000.00",
  lineTotal: "15000.00",
  refundedAmount: "0.00",
  remainingAmount: "15000.00",
  ...over,
});

describe("разбор количества и денег", () => {
  it("принимает запятую и до трёх/двух знаков, отклоняет лишнее", () => {
    expect(parseQtyMilli("1,5")).toBe(BigInt(1500));
    expect(parseQtyMilli("0.333")).toBe(BigInt(333));
    expect(parseQtyMilli("0.3334")).toBeNull();
    expect(parseQtyMilli("-1")).toBeNull();
    expect(parseQtyMilli("abc")).toBeNull();
    expect(parseCents("5000")).toBe(BigInt(500000));
    expect(parseCents("5000,5")).toBe(BigInt(500050));
    expect(parseCents("1.234")).toBeNull();
    expect(formatCents(BigInt(500050))).toBe("5000.50");
    expect(formatMilli(BigInt(333))).toBe("0.333");
  });
});

describe("сумма возврата совпадает с серверным расчётом", () => {
  it("lineRefundCents == lineTotal сервера для набора количеств и цен", () => {
    const prices = ["8500.00", "42000.00", "1999.00", "16000.00", "333.00"];
    const qtys = ["0.001", "0.2", "0.333", "0.35", "1.5", "2.999", "7"];
    for (const price of prices) {
      for (const qty of qtys) {
        const it = item({ unitCode: "kg", unitPrice: price, remainingQty: "100.000", remainingAmount: "99999999.00" });
        const expected = lineTotal(new Prisma.Decimal(qty), new Prisma.Decimal(price)).mul(100).toFixed(0);
        expect(lineRefundCents(parseQtyMilli(qty)!, it).toString()).toBe(expected);
      }
    }
  });

  it("возврат остатка позиции берёт остаток суммы, без потери", () => {
    // продано 0.333 кг × 8500 = 2831; уже возвращено 0.200 (1700) -> остаток 0.133 = 1131
    const it = item({ unitCode: "kg", unitPrice: "8500.00", qty: "0.333", refundedQty: "0.200", remainingQty: "0.133", lineTotal: "2831.00", refundedAmount: "1700.00", remainingAmount: "1131.00" });
    expect(lineRefundCents(BigInt(133), it)).toBe(BigInt(113100));
  });
});

describe("проверка количества", () => {
  it("пусто — пропуск, штучный только целое, не больше остатка", () => {
    expect(checkQty("", item())).toBe("empty");
    expect(checkQty("2", item())).toEqual({ ok: true, milli: BigInt(2000) });
    expect(checkQty("1.5", item())).toEqual({ ok: false });
    expect(checkQty("4", item())).toEqual({ ok: false });
    expect(checkQty("0", item())).toEqual({ ok: false });
    expect(checkQty("0.5", item({ unitCode: "kg" }))).toEqual({ ok: true, milli: BigInt(500) });
  });
});

describe("выплата по способам оплаты", () => {
  const caps = payoutCaps(
    [{ method: "CASH", amount: "5000.00" }, { method: "CARD", amount: "10000.00" }],
    [{ method: "CARD", amount: "5000.00" }],
  );
  it("лимит = оплачено − уже возвращено", () => {
    expect(caps).toEqual({ CASH: BigInt(500000), CARD: BigInt(500000) });
  });
  it("по умолчанию сначала наличные, остаток на карту", () => {
    expect(defaultPayout(BigInt(700000), caps)).toEqual({ CASH: BigInt(500000), CARD: BigInt(200000) });
    expect(defaultPayout(BigInt(300000), caps)).toEqual({ CASH: BigInt(300000), CARD: BigInt(0) });
  });
  it("проверяет сумму и лимиты", () => {
    expect(checkPayout(BigInt(700000), { CASH: BigInt(500000), CARD: BigInt(200000) }, caps)).toBe("ok");
    expect(checkPayout(BigInt(700000), { CASH: BigInt(500000), CARD: BigInt(100000) }, caps)).toBe("sum");
    expect(checkPayout(BigInt(700000), { CASH: BigInt(600000), CARD: BigInt(100000) }, caps)).toBe("cap");
    expect(checkPayout(BigInt(700000), { CASH: -BigInt(1), CARD: BigInt(700001) }, caps)).toBe("sum");
  });
});

describe("словарь возврата", () => {
  it("ru и uz-Latn: одинаковые ключи и подстановки", () => {
    const ru = refundMessages.ru as Record<string, string>;
    const uz = refundMessages["uz-Latn"] as Record<string, string>;
    expect(Object.keys(uz).sort()).toEqual(Object.keys(ru).sort());
    const vars = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();
    for (const key of Object.keys(ru)) expect(vars(uz[key])).toEqual(vars(ru[key]));
  });
});
