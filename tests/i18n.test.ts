import { LOCALES } from "@/lib/i18n/config";
import { formatMoney } from "@/lib/format";
import { messages, translate, unitLabel, type MessageKey } from "@/lib/i18n/messages";

const keys = Object.keys(messages.ru) as MessageKey[];
const placeholders = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();

describe("словарь i18n", () => {
  it("во всех языках одинаковый набор ключей", () => {
    for (const locale of LOCALES) {
      expect(Object.keys(messages[locale]).sort()).toEqual([...keys].sort());
    }
  });

  it("нет пустых строк", () => {
    for (const locale of LOCALES) {
      for (const key of keys) expect(messages[locale][key].trim()).not.toBe("");
    }
  });

  it("плейсхолдеры {name} совпадают в переводах", () => {
    for (const key of keys) {
      expect(placeholders(messages["uz-Latn"][key])).toEqual(placeholders(messages.ru[key]));
    }
  });

  it("подстановка значений и подписи единиц", () => {
    expect(translate("ru", "products.pageOf", { page: 2, pages: 5 })).toBe("Страница 2 из 5");
    expect(unitLabel("ru", "kg")).toBe("кг");
    expect(unitLabel("uz-Latn", "pcs")).toBe("dona");
    expect(unitLabel("ru", "m2")).toBe("m2");
  });
});

describe("formatMoney", () => {
  it("целые без копеек, с разрядами", () => {
    expect(formatMoney("12500.00", "сум")).toBe("12\u00a0500\u00a0сум");
    expect(formatMoney("999.00", "сум")).toBe("999\u00a0сум");
    expect(formatMoney("1234567.00", "сум")).toBe("1\u00a0234\u00a0567\u00a0сум");
  });

  it("ненулевые копейки показываются", () => {
    expect(formatMoney("1500.50", "сум")).toBe("1\u00a0500,50\u00a0сум");
  });
});
