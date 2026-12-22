import { dictationLang, mergeSpoken } from "@/components/catalog/dictation";
import { joinSeries } from "@/components/admin/quick-entry-logic";
import { emptyForm, seriesCarry } from "@/components/catalog/quick-add-flow";

test("серия в магазине: цена, цена прихода, категория и единица переходят; название, код и количество нет", () => {
  const saved = { ...emptyForm("u1"), barcode: "4601", name: "04", categoryId: "c1", salePrice: "25000", costPrice: "18000", qty: "3" };
  const next = { ...emptyForm("pcs"), barcode: "4602", ...seriesCarry(saved) };
  expect(next).toMatchObject({ unitId: "u1", categoryId: "c1", salePrice: "25000", costPrice: "18000", barcode: "4602", name: "", qty: "" });
});

describe("серия оттенков: общее начало + оттенок", () => {
  test("«Лак Essie» + «04» = «Лак Essie 04», лишние пробелы убираются", () => {
    expect(joinSeries("Лак Essie", "04")).toBe("Лак Essie 04");
    expect(joinSeries("  Лак   Essie ", "  04 ")).toBe("Лак Essie 04");
    expect(joinSeries("Помада Maybelline", "Красный бархат")).toBe("Помада Maybelline Красный бархат");
  });

  test("без общего начала остаётся оттенок, без оттенка — начало", () => {
    expect(joinSeries("", "04")).toBe("04");
    expect(joinSeries("Лак Essie", "")).toBe("Лак Essie");
  });

  test("не длиннее 200 знаков", () => {
    expect(joinSeries("а".repeat(150), "б".repeat(150)).length).toBeLessThanOrEqual(200);
  });
});

describe("диктовка названия", () => {
  test("язык распознавания по языку интерфейса", () => {
    expect(dictationLang("ru")).toBe("ru-RU");
    expect(dictationLang("uz-Latn")).toBe("uz-UZ");
  });

  test("продиктованное дописывается через пробел, пустое ничего не меняет", () => {
    expect(mergeSpoken("", " лак для ногтей ")).toBe("лак для ногтей");
    expect(mergeSpoken("Лак Essie ", "красный  04")).toBe("Лак Essie красный 04");
    expect(mergeSpoken("Лак", "   ")).toBe("Лак");
  });

  test("название не длиннее предела", () => {
    expect(mergeSpoken("а".repeat(195), "бббббббббб")).toHaveLength(200);
  });
});
