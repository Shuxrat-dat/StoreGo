import { cleanName, NAME_READS_PER_DAY, takeQuota } from "@/modules/catalog/name-reader";

// Чтение названия по фото: чистая логика (сеть и база не используются, данные синтетические).
describe("cleanName", () => {
  it("убирает лишние пробелы и переводы строк", () => {
    expect(cleanName("  Coca-Cola \n 1,5  л ")).toBe("Coca-Cola 1,5 л");
  });
  it("пустое и не строка — null", () => {
    expect(cleanName("   ")).toBeNull();
    expect(cleanName(null)).toBeNull();
    expect(cleanName(42)).toBeNull();
  });
  it("обрезает до 200 знаков", () => {
    expect(cleanName("а".repeat(300))?.length).toBe(200);
  });
});

describe("takeQuota", () => {
  it("пускает ровно NAME_READS_PER_DAY раз в день на магазин, на следующий день счёт заново", () => {
    const day1 = new Date("2026-12-16T10:00:00Z");
    for (let i = 0; i < NAME_READS_PER_DAY; i++) expect(takeQuota("t-limit", day1)).toBe(true);
    expect(takeQuota("t-limit", day1)).toBe(false);
    expect(takeQuota("t-other", day1)).toBe(true);
    expect(takeQuota("t-limit", new Date("2026-12-17T10:00:00Z"))).toBe(true);
  });
});
