import { Prisma } from "@/generated/prisma/client";
import { BOOST_SHOWN_FROM, computeForecast, roundUpQty, type ForecastProduct, type SoldDay } from "@/modules/inventory/forecast";

// Прогноз закупки — чистая логика, без базы. Даты: 02.11.2026 — понедельник, 07.11 — суббота, 08.11 — воскресенье.
const WEEKDAYS = ["2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05", "2026-11-06"];
const WEEKEND = ["2026-11-07", "2026-11-08"];

const D = (v: string | number) => new Prisma.Decimal(v);
const product = (id: string, stock: string, extra: Partial<ForecastProduct> = {}): ForecastProduct => ({
  id,
  name: `Товар ${id}`,
  unitCode: "pcs",
  allowsFraction: false,
  stock: D(stock),
  minStock: D(0),
  avgCost: D(0),
  ...extra,
});
const soldEach = (id: string, dates: string[], perDay: string): SoldDay[] => dates.map((date) => ({ date, productId: id, qty: D(perDay) }));

describe("прогноз закупки: округление", () => {
  it("штучные — вверх до целого; дробные — до 0,5 при малых и до целого при больших; ноль и минус — 0", () => {
    expect(roundUpQty(D("0.2"), false).toString()).toBe("1");
    expect(roundUpQty(D("32"), false).toString()).toBe("32");
    expect(roundUpQty(D("1.1"), true).toString()).toBe("1.5");
    expect(roundUpQty(D("1"), true).toString()).toBe("1");
    expect(roundUpQty(D("9.51"), true).toString()).toBe("10");
    expect(roundUpQty(D("10.2"), true).toString()).toBe("11");
    expect(roundUpQty(D("0"), true).toString()).toBe("0");
    expect(roundUpQty(D("-3"), false).toString()).toBe("0");
  });
});

describe("прогноз закупки: расчёт", () => {
  it("уровни, количество, стоимость и порядок: закончилось → критично → скоро; без цены закупки суммы нет", () => {
    const products = [
      product("A", "10", { avgCost: D(1000) }), // 6 в день → хватает на 1,67 дня
      product("B", "100"), // 1 в день → хватает на 100 дней, в список не попадает
      product("C", "0"), // закончился
      product("D", "3", { minStock: D(5) }), // продаж нет, но ниже минимума
      product("E", "1", { allowsFraction: true, unitCode: "kg", avgCost: D(2000) }), // 0,3 в день → 3,3 дня
      product("F", "7"), // не продавался и без минимума — просто каталог
    ];
    const sold = [...soldEach("A", WEEKDAYS, "6"), ...soldEach("B", WEEKDAYS, "1"), ...soldEach("C", WEEKDAYS, "2"), ...soldEach("E", WEEKDAYS, "0.3")];
    const f = computeForecast(products, sold, WEEKDAYS);

    expect(f.enough).toBe(true);
    expect(f.operatingDays).toBe(5);
    expect(f.items.map((i) => [i.productId, i.level])).toEqual([
      ["C", "out"],
      ["A", "critical"],
      ["D", "critical"],
      ["E", "soon"],
    ]);
    const by = Object.fromEntries(f.items.map((i) => [i.productId, i]));
    expect(by.C.suggest).toBe("14.000"); // 2 × 7 дней
    expect(by.A).toMatchObject({ suggest: "32.000", daysLeft: "1.67", cost: "32000.00" }); // 6 × 7 − 10
    expect(by.D).toMatchObject({ suggest: "7.000", daysLeft: null, cost: null }); // минимум 5 × 2 − 3; цена закупки неизвестна
    expect(by.E).toMatchObject({ suggest: "1.500", cost: "3000.00" }); // 0,3 × 7 − 1 = 1,1 → 1,5
    expect(by.C.cost).toBeNull();
  });

  it("мало дней с продажами: скорость не считаем, остаются только товары ниже минимума", () => {
    const products = [product("A", "10"), product("C", "0"), product("D", "3", { minStock: D(5) })];
    const two = WEEKDAYS.slice(0, 2);
    const f = computeForecast(products, [...soldEach("A", two, "6"), ...soldEach("C", two, "2")], two);
    expect(f.enough).toBe(false);
    expect(f.items.map((i) => i.productId)).toEqual(["D"]);
    expect(f.items[0]).toMatchObject({ suggest: "7.000", daysLeft: null });
  });

  it("в выходные продаётся заметно больше — потребность растёт мягко (коэффициент (300 + процент) / 300)", () => {
    const dates = [...WEEKDAYS, ...WEEKEND];
    const f = computeForecast([product("A", "10")], [...soldEach("A", WEEKDAYS, "5"), ...soldEach("A", WEEKEND, "10")], dates); // 45 за 7 дней
    expect(f.items[0].weekendBoost).toBe(100);
    expect(f.items[0].daysLeft).toBe("1.56");
    expect(f.items[0].suggest).toBe("50.000"); // 45 × 7 / 7 × 400 / 300 − 10 = 60 − 10

    // Разница меньше порога — поправки нет.
    const flat = computeForecast([product("A", "10")], [...soldEach("A", WEEKDAYS, "5"), ...soldEach("A", WEEKEND, "5")], dates);
    expect(BOOST_SHOWN_FROM).toBe(20);
    expect(flat.items[0].weekendBoost).toBeNull();
    expect(flat.items[0].suggest).toBe("25.000"); // 35 × 7 / 7 − 10
  });

  it("возврат уменьшает расход: проданное передаётся за вычетом возвращённого", () => {
    const sold = [...soldEach("A", WEEKDAYS, "6"), { date: WEEKDAYS[0], productId: "A", qty: D("-6") }]; // за пять дней нетто 24
    const f = computeForecast([product("A", "10")], sold, WEEKDAYS);
    expect(f.items[0]).toMatchObject({ level: "soon", daysLeft: "2.08" }); // 10 × 5 / 24
  });

  it("товар без продаж и без минимума не попадает; пустой магазин — пустой список", () => {
    expect(computeForecast([product("A", "0")], [], []).items).toEqual([]);
  });
});
