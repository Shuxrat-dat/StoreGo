import { filterPluItems, planPlu, suggestGroup, type PlanProduct } from "@/modules/catalog/weighed-plan";

describe("suggestGroup", () => {
  it.each([
    ["Анор Катта", "fruit"],
    ["Мандаринча \"Райхон\"", "fruit"],
    ["LEMON", "fruit"],
    ["Сыр Gouda", "dairy"],
    ["Восточный сыр", "dairy"],
    ["Домашний печенье", "sweets"],
    ["Творожное Mehribon", "sweets"],
    ["Колбаса куринная \"Бахт\"", "meat"],
    ["Сосиска Бахт", "meat"],
    ["Ичак азизон", "meat"],
  ])("%s -> %s", (name, group) => expect(suggestGroup(name)).toBe(group));

  it("не угадывает неоднозначное", () => {
    for (const n of ["Шериф Ф65 майда 1 кг", "QIZIL LAVLAGI", "Miller", "OLE"]) expect(suggestGroup(n)).toBeNull();
  });
});

describe("planPlu", () => {
  const p = (id: string, name: string, categoryKey: string, plu: string | null = null): PlanProduct => ({ id, name, categoryKey, plu });

  it("диапазон на категорию, по алфавиту, зарезервированные и занятые пропускаются, готовые не меняются", () => {
    const rows = planPlu(
      [p("1", "Банан", "fruit"), p("2", "Анор", "fruit", "11"), p("3", "Яблоко", "fruit"), p("4", "Сыр", "dairy")],
      { start: 10, size: 5, order: ["fruit", "dairy"] },
    );
    const by = Object.fromEntries(rows.map((r) => [r.id, r]));
    expect(by["2"]).toMatchObject({ plu: 11, reason: "KEPT" });
    expect(by["1"].plu).toBe(10);
    expect(by["3"].plu).toBe(12);
    expect(by["4"].plu).toBe(15);
  });

  it("повторный запуск ничего не меняет", () => {
    const first = planPlu([p("1", "A", "x"), p("2", "B", "x")]);
    const again = planPlu(first.map((r) => p(r.id, r.name, r.categoryKey, String(r.plu))));
    expect(again.map((r) => r.plu)).toEqual(first.map((r) => r.plu));
    expect(again.every((r) => r.reason === "KEPT")).toBe(true);
  });

  it("не выходит за диапазон и не занимает 9999", () => {
    const rows = planPlu([p("1", "A", "x"), p("2", "B", "x"), p("3", "C", "x")], { size: 2 });
    expect(rows.map((r) => r.reason)).toEqual([undefined, undefined, "NO_ROOM"]);
    const top = planPlu([p("1", "A", "x"), p("2", "B", "x")], { ranges: { x: { from: 9998 } }, size: 10 });
    expect(top.map((r) => r.plu)).toEqual([9998, null]);
  });
});

describe("filterPluItems", () => {
  const items = [
    { id: "1", name: "Сыр Gouda", plu: 300, category: "Сыры", price: "1", imageUrl: null },
    { id: "2", name: "Анор", plu: 11, category: "Фрукты", price: "1", imageUrl: null },
    { id: "3", name: "Лимон", plu: 12, category: "Фрукты", price: "1", imageUrl: null },
  ];
  it("сортировка по PLU и по названию", () => {
    expect(filterPluItems(items, {}).map((i) => i.plu)).toEqual([11, 12, 300]);
    expect(filterPluItems(items, { sort: "name" }).map((i) => i.name)).toEqual(["Анор", "Лимон", "Сыр Gouda"]);
  });
  it("поиск по названию и по началу номера, фильтр по категории", () => {
    expect(filterPluItems(items, { q: "gouda" }).map((i) => i.id)).toEqual(["1"]);
    expect(filterPluItems(items, { q: "1" }).map((i) => i.plu)).toEqual([11, 12]);
    expect(filterPluItems(items, { category: "Фрукты" })).toHaveLength(2);
  });
});
