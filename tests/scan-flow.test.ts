import { quickaddMessages } from "@/lib/i18n/quickadd-messages";
import { addScanned, incrementQty, isDigitBarcode, isPossibleBarcode, matchByName, type PurchaseRow } from "@/components/stock/scan-flow";

const milk = { id: "p1", name: "Sut 1L", unitCode: "pcs" };
const banana = { id: "p2", name: "Banan", unitCode: "kg" };

describe("что считать штрихкодом", () => {
  it("цифры 4–32 — штрихкод; код с цифрой и латиницей — возможный штрихкод; обычное слово — нет", () => {
    expect(isDigitBarcode("4780001234567")).toBe(true);
    expect(isDigitBarcode("123")).toBe(false);
    expect(isDigitBarcode("12ab")).toBe(false);
    expect(isPossibleBarcode("AB-1234")).toBe(true);
    expect(isPossibleBarcode("Banan")).toBe(false);
    expect(isPossibleBarcode("sut 1l")).toBe(false);
  });
});

describe("увеличение количества", () => {
  it("целое, дробное и пустое", () => {
    expect(incrementQty("1")).toBe("2");
    expect(incrementQty("9")).toBe("10");
    expect(incrementQty("1,5")).toBe("2,5");
    expect(incrementQty("0.250")).toBe("1,25");
    expect(incrementQty("")).toBe("1");
    expect(incrementQty("abc")).toBe("1");
  });
});

describe("добавление отсканированного товара", () => {
  it("новый штучный — с количеством 1, весовой — пустое количество", () => {
    const a = addScanned([], milk);
    expect(a).toEqual({ rows: [{ productId: "p1", qty: "1", unitCost: "" }], index: 0, isNew: true });
    const b = addScanned(a.rows, banana);
    expect(b.rows[1]).toEqual({ productId: "p2", qty: "", unitCost: "" });
    expect(b.index).toBe(1);
    expect(b.isNew).toBe(true);
  });

  it("повторный скан увеличивает количество и не меняет цену", () => {
    const rows: PurchaseRow[] = [{ productId: "p1", qty: "2", unitCost: "14000" }];
    const next = addScanned(rows, milk);
    expect(next.rows).toEqual([{ productId: "p1", qty: "3", unitCost: "14000" }]);
    expect(next.isNew).toBe(false);
    expect(next.index).toBe(0);
  });
});

describe("поиск по названию", () => {
  const list = [{ name: "Sut 1L" }, { name: "Qaymoqli sut" }, { name: "Banan" }, { name: "Suv 0.5L" }];
  it("сначала начинающиеся с запроса, затем содержащие; регистр не важен", () => {
    expect(matchByName(list, "su").map((p) => p.name)).toEqual(["Sut 1L", "Suv 0.5L", "Qaymoqli sut"]);
    expect(matchByName(list, "BAN").map((p) => p.name)).toEqual(["Banan"]);
  });
  it("пустой запрос и лимит", () => {
    expect(matchByName(list, "  ")).toEqual([]);
    expect(matchByName(list, "s", 2)).toHaveLength(2);
  });
});

describe("словарь быстрого добавления", () => {
  it("ru и uz-Latn: одинаковые ключи и подстановки", () => {
    const ru = quickaddMessages.ru as Record<string, string>;
    const uz = quickaddMessages["uz-Latn"] as Record<string, string>;
    expect(Object.keys(uz).sort()).toEqual(Object.keys(ru).sort());
    const vars = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();
    for (const key of Object.keys(ru)) expect(vars(uz[key])).toEqual(vars(ru[key]));
  });
});
