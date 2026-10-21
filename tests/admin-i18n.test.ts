import { LOCALES } from "@/lib/i18n/config";
import { adminMessages, adminTranslate, type AdminKey } from "@/lib/i18n/admin-messages";

const keys = Object.keys(adminMessages.ru) as AdminKey[];
const placeholders = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();

describe("словарь админки", () => {
  it("во всех языках одинаковый набор ключей", () => {
    for (const locale of LOCALES) {
      expect(Object.keys(adminMessages[locale]).sort()).toEqual([...keys].sort());
    }
  });

  it("нет пустых строк", () => {
    for (const locale of LOCALES) {
      for (const key of keys) expect(adminMessages[locale][key].trim()).not.toBe("");
    }
  });

  it("плейсхолдеры совпадают в переводах", () => {
    for (const key of keys) {
      expect(placeholders(adminMessages["uz-Latn"][key])).toEqual(placeholders(adminMessages.ru[key]));
    }
  });

  it("подстановка значений", () => {
    expect(adminTranslate("ru", "leads.page", { page: 2, pages: 5 })).toBe("Страница 2 из 5");
  });
});
