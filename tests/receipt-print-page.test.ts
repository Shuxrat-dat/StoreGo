import { receiptPageCss } from "@/components/kassa/print-page-size";

// Лист печати чека по высоте чека (без него принтер тянет пустую ленту).
describe("лист печати чека", () => {
  test("ширина — печатная зона ленты, высота — по чеку с запасом", () => {
    // 378 px = 100 мм
    expect(receiptPageCss("58", 378)).toBe("@page { size: 48mm 105mm; margin: 0; }");
    expect(receiptPageCss("80", 377)).toBe("@page { size: 72mm 104mm; margin: 0; }");
  });

  test("короткий чек не превращается в альбомный лист", () => {
    expect(receiptPageCss("58", 40)).toBe("@page { size: 48mm 49mm; margin: 0; }");
  });
});
