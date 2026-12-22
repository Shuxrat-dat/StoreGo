import { heldKey, holdCart, MAX_HELD, parseHeld, removeHeld, takeCart, type HeldCart } from "@/components/kassa/held-carts";

// Отложенный чек (H5, D96): логика без React.

type C = { id: string; name: string };
const now = new Date("2026-12-05T10:00:00Z");
const line = (productId: string, qtyMilli = 1000) => ({ productId, qtyMilli });

describe("отложенные корзины", () => {
  it("откладывает непустую корзину с клиентом; пустую — нет; больше MAX_HELD — нет", () => {
    expect(holdCart<C>([], { lines: [], customer: null }, now, "x")).toBeNull();
    let list: HeldCart<C>[] = [];
    for (let i = 0; i < MAX_HELD; i++) list = holdCart(list, { lines: [line("p" + i)], customer: i === 0 ? { id: "c", name: "Ali" } : null }, now, "h" + i)!;
    expect(list).toHaveLength(5);
    expect(list[0]).toMatchObject({ id: "h0", savedAt: now.toISOString(), customer: { id: "c", name: "Ali" } });
    expect(holdCart(list, { lines: [line("p9")], customer: null }, now, "h9")).toBeNull();
  });

  it("возврат при пустой кассе убирает корзину из списка; при набранной — меняет местами", () => {
    const list: HeldCart<C>[] = [{ id: "a", savedAt: now.toISOString(), lines: [line("p1", 2000)], customer: null }];
    const empty = takeCart(list, "a", { lines: [], customer: null }, now, "n")!;
    expect(empty.restored.lines).toEqual([line("p1", 2000)]);
    expect(empty.list).toEqual([]);
    const swap = takeCart(list, "a", { lines: [line("p2")], customer: { id: "c", name: "Vali" } }, now, "n")!;
    expect(swap.list).toEqual([{ id: "n", savedAt: now.toISOString(), lines: [line("p2")], customer: { id: "c", name: "Vali" } }]);
    expect(takeCart(list, "missing", { lines: [], customer: null }, now, "n")).toBeNull();
    expect(removeHeld(list, "a")).toEqual([]);
  });

  it("сохранённые данные: повреждённые и чужие строки отбрасываются; ключ — кассир и смена", () => {
    expect(parseHeld(null)).toEqual([]);
    expect(parseHeld("не json")).toEqual([]);
    expect(parseHeld(JSON.stringify({ a: 1 }))).toEqual([]);
    const good = { id: "a", savedAt: now.toISOString(), lines: [{ productId: "p", qtyMilli: 1500, price: "4000.00" }], customer: null };
    const bad = { id: "b", savedAt: now.toISOString(), lines: [{ productId: "p", qtyMilli: -1 }], customer: null };
    expect(parseHeld(JSON.stringify([good, bad, { id: "c" }]))).toEqual([good]);
    expect(heldKey("u1", "s1")).toBe("storego.held.u1.s1");
  });
});
