import { coinsLimit } from "@/components/kassa/coins";
import { buildReceiptBytes, encodeText, type BuildOptions, type PrintableReceipt } from "@/modules/printing/escpos";
import { customersMessages } from "@/lib/i18n/customers-messages";
import { translate, messages } from "@/lib/i18n/messages";
import type { Locale } from "@/lib/i18n/config";

describe("лимит монет на кассе", () => {
  it("не больше баланса и не больше доли чека, вниз до целого", () => {
    expect(coinsLimit(BigInt(10_000), 5_000, "30.00")).toBe(3_000);
    expect(coinsLimit(BigInt(10_000), 1_000, "30.00")).toBe(1_000);
    expect(coinsLimit(BigInt(9_999), 5_000, "30.00")).toBe(2_999);
    expect(coinsLimit(BigInt(10_000), 5_000, "100.00")).toBe(5_000);
  });

  it("выключено (0%), нет баланса или пустой чек — 0", () => {
    expect(coinsLimit(BigInt(10_000), 5_000, "0.00")).toBe(0);
    expect(coinsLimit(BigInt(10_000), 0, "30.00")).toBe(0);
    expect(coinsLimit(BigInt(0), 5_000, "30.00")).toBe(0);
  });
});

describe("словари: ключи монет есть на ru и uz-Latn с одинаковыми подстановками", () => {
  const vars = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();
  it("pos.coins.*, pos.receipt.*, pos.pay.coins", () => {
    const ru = messages.ru as Record<string, string>;
    const uz = messages["uz-Latn"] as Record<string, string>;
    const keys = Object.keys(ru).filter((k) => k.startsWith("pos.coins.") || k === "pos.pay.coins" || k === "pos.sale.error.coins" || ["pos.receipt.customer", "pos.receipt.earned", "pos.receipt.welcome", "pos.receipt.coinsBalance"].includes(k));
    expect(keys.length).toBeGreaterThanOrEqual(12);
    for (const k of keys) {
      expect(uz[k]).toBeTruthy();
      expect(vars(uz[k])).toEqual(vars(ru[k]));
    }
  });
});

describe("чек на принтере: монеты клиента", () => {
  const locale: Locale = "ru";
  const receipt: PrintableReceipt = {
    number: 5,
    createdAt: "2026-10-30T08:15:00.000Z",
    total: "10000.00",
    items: [{ name: "Хлеб", unitCode: "pcs", qty: "2.000", unitPrice: "5000.00", lineTotal: "10000.00" }],
    payments: [
      { method: "CASH", amount: "7000.00" },
      { method: "COINS", amount: "3000.00" },
    ],
    customer: { name: "Али" },
    loyalty: { accrued: 700, welcome: 1000, balance: 1700 },
  };
  const labels = (withLoyalty: boolean): BuildOptions["labels"] => ({
    brand: "StoreGo",
    notFiscal: translate(locale, "pos.receipt.notFiscal"),
    copy: translate(locale, "pos.receipt.copy"),
    title: translate(locale, "pos.receipt.title", { number: 5 }),
    total: translate(locale, "pos.total"),
    cash: translate(locale, "pos.pay.cash"),
    card: translate(locale, "pos.pay.card"),
    coins: translate(locale, "pos.pay.coins"),
    debt: translate(locale, "pos.pay.debt"),
    ...(withLoyalty
      ? {
          customer: translate(locale, "pos.receipt.customer"),
          earned: translate(locale, "pos.receipt.earned"),
          welcome: translate(locale, "pos.receipt.welcome"),
          coinsBalance: translate(locale, "pos.receipt.coinsBalance"),
        }
      : {}),
    received: translate(locale, "pos.received"),
    change: translate(locale, "pos.change"),
    thanks: translate(locale, "pos.receipt.thanks"),
    currency: translate(locale, "pos.currency"),
  });
  const opts = (withLoyalty: boolean): BuildOptions => ({
    width: "80",
    codepage: 866,
    storeName: "Магазин",
    unitLabel: () => "шт",
    labels: labels(withLoyalty),
  });
  const has = (bytes: Uint8Array, text: string) => {
    const needle = encodeText(text, 866);
    outer: for (let i = 0; i <= bytes.length - needle.length; i++) {
      for (let j = 0; j < needle.length; j++) if (bytes[i + j] !== needle[j]) continue outer;
      return true;
    }
    return false;
  };

  it("оплата монетами, начислено, приветственные и баланс печатаются", () => {
    const bytes = buildReceiptBytes(receipt, opts(true));
    for (const text of ["Монетами", "Клиент", "Али", "Начислено монет", "+700", "Приветственные монеты", "+1 000", "Баланс монет", "1 700"]) {
      expect(has(bytes, text)).toBe(true);
    }
  });

  it("без подписей или без монет строки клиента не печатаются", () => {
    expect(has(buildReceiptBytes(receipt, opts(false)), "Баланс монет")).toBe(false);
    expect(has(buildReceiptBytes({ ...receipt, customer: null, loyalty: null }, opts(true)), "Баланс монет")).toBe(false);
  });
});

describe("словарь раздела «Клиенты», монет и ускорителей", () => {
  it("ru и uz-Latn: одинаковые ключи и подстановки", () => {
    const ru = customersMessages.ru as Record<string, string>;
    const uz = customersMessages["uz-Latn"] as Record<string, string>;
    const vars = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();
    expect(Object.keys(uz).sort()).toEqual(Object.keys(ru).sort());
    for (const key of Object.keys(ru)) expect(vars(uz[key])).toEqual(vars(ru[key]));
    expect(Object.keys(ru).filter((k) => k.startsWith("boosters.")).length).toBeGreaterThanOrEqual(25);
  });
});
