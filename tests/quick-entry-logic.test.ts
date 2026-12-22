import { barcodeWarning, dayKey, findExact, isValidBarcode, normalizeCategory, normalizeName } from "@/components/admin/quick-entry-logic";

describe("быстрый ввод в справочник: штрихкод", () => {
  it("допустимы 4–32 знака: цифры, буквы, дефис; лишние пробелы вокруг игнорируются", () => {
    expect(isValidBarcode(" 4006381333931 ")).toBe(true);
    expect(isValidBarcode("AB-1234")).toBe(true);
    for (const bad of ["12", "", "код 123", "1".repeat(33), "12_34"]) expect(isValidBarcode(bad)).toBe(false);
  });

  it("предупреждает только о неверной контрольной цифре EAN-8, UPC-A и EAN-13", () => {
    expect(barcodeWarning("4006381333931")).toBeNull();
    expect(barcodeWarning("4006381333932")).toBe("badCheckDigit");
    expect(barcodeWarning("96385074")).toBeNull();
    expect(barcodeWarning("96385075")).toBe("badCheckDigit");
    expect(barcodeWarning("036000291452")).toBeNull();
    // Другая длина и коды с буквами контрольной цифры не имеют: предупреждения нет.
    expect(barcodeWarning("12345678901")).toBeNull();
    expect(barcodeWarning("AB-12345")).toBeNull();
  });
});

describe("быстрый ввод в справочник: названия и категории", () => {
  it("название: лишние пробелы убираются", () => {
    expect(normalizeName("  Молоко   1  л ")).toBe("Молоко 1 л");
  });

  it("категория берёт написание существующей без учёта регистра и пробелов", () => {
    expect(normalizeCategory("  молочка ", ["Молочка", "Выпечка"])).toBe("Молочка");
    expect(normalizeCategory("ВЫПЕЧКА", ["Молочка", "Выпечка"])).toBe("Выпечка");
  });

  it("новая категория получает заглавную первую букву, пустая остаётся пустой", () => {
    expect(normalizeCategory("напитки безалкогольные", ["Молочка"])).toBe("Напитки безалкогольные");
    expect(normalizeCategory("   ", ["Молочка"])).toBe("");
  });
});

describe("быстрый ввод в справочник: служебное", () => {
  it("точное совпадение штрихкода среди найденных по подстроке", () => {
    const items = [{ barcode: "40063813339310", name: "длиннее" }, { barcode: "4006381333931", name: "нужный" }];
    expect(findExact(items, " 4006381333931 ")?.name).toBe("нужный");
    expect(findExact(items, "4006")).toBeUndefined();
  });

  it("ключ дня в локальной дате с ведущими нулями", () => {
    expect(dayKey(new Date(2026, 0, 5, 23, 59))).toBe("2026-01-05");
    expect(dayKey(new Date(2026, 11, 31, 0, 1))).toBe("2026-12-31");
  });
});
