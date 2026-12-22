import { catalogToCsv, parseCsv } from "@/modules/catalog/csv";

describe("выгрузка справочника в CSV", () => {
  it("пустой справочник: только заголовок с BOM", () => {
    expect(catalogToCsv([])).toBe("\uFEFFbarcode,name,category,unit\r\n");
  });

  it("то, что выгружено, загрузка читает обратно без потерь (запятая, кавычки, перевод строки)", () => {
    const items = [
      { barcode: "4006381333931", name: "Чай, зелёный", category: "", unitCode: "pcs" },
      { barcode: "AB-1234", name: 'Сок "Яблоко"\n1 л', category: "Напитки", unitCode: "l" },
    ];
    const rows = parseCsv(catalogToCsv(items));
    expect(rows[0]).toEqual(["barcode", "name", "category", "unit"]);
    expect(rows.slice(1, 3)).toEqual(items.map((i) => [i.barcode, i.name, i.category, i.unitCode]));
  });
});
