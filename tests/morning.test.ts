import { renderMorningBuy, renderMorningForRole, type BuySnapshot } from "@/modules/notifications/morning";
import type { DailyReportSnapshot } from "@/modules/notifications/report";
import { morningSlots } from "@/modules/notifications/schedule";

// Тексты утренних сообщений — чистая логика, без базы и Telegram.
const NBSP = " ";
const base: DailyReportSnapshot = {
  version: 2,
  storeName: "Барака",
  reportDate: "2026-11-07",
  generatedAt: "2026-11-08T04:00:00.000Z",
  salesCount: 4,
  revenue: "1000000.00",
  cash: "600000.00",
  card: "400000.00",
  profit: "250000.00",
  prevWeek: { date: "2026-10-31", salesCount: 5, revenue: "800000.00" },
  topProfit: [
    { productId: "a", name: "Молоко", unitCode: "pcs", qty: "30.000", profit: "90000.00" },
    { productId: "b", name: "Сыр", unitCode: "kg", qty: "1.500", profit: "40000.00" },
  ],
  dormant: { count: 12, items: Array.from({ length: 10 }, (_, i) => ({ productId: `d${i}`, name: `Старьё ${i + 1}`, unitCode: "pcs", qty: "2.000" })), frozen: "500000.00", frozenUnknown: 0 },
  lowStock: [],
};

describe("утренняя сводка: текст по ролям", () => {
  it("владелец: сравнение, прибыль и маржа, топ по прибыли, «лежачие» товары и замороженные деньги", () => {
    const text = renderMorningForRole({ snapshot: base, role: "OWNER", locale: "ru" })!;
    expect(text).toContain("Итоги вчера, 07.11.2026 · Барака");
    expect(text).toContain(`Чеков: 4 · средний чек: 250${NBSP}000${NBSP}сум`);
    expect(text).toContain(`(31.10.2026): +25% (было 800${NBSP}000${NBSP}сум)`);
    expect(text).toContain(`Прибыль: 250${NBSP}000${NBSP}сум · маржа 25%`);
    expect(text).toContain("Топ-5 по прибыли:");
    expect(text).toContain(`1. Молоко — 30 шт · прибыль 90${NBSP}000${NBSP}сум`);
    expect(text).toContain(`2. Сыр — 1,5 кг · прибыль 40${NBSP}000${NBSP}сум`);
    expect(text).toContain("Без движения 30+ дней (12):");
    expect(text).toContain("Старьё 10 — 2 шт");
    expect(text).toContain("… и ещё 2"); // показаны 10 из 12
    expect(text).toContain(`Заморожено в остатках: 500${NBSP}000${NBSP}сум`);
  });

  it("администратор: список без закупочных денег, без топа по прибыли, прибыли и маржи", () => {
    const text = renderMorningForRole({ snapshot: base, role: "ADMIN", locale: "ru" })!;
    expect(text).toContain("Без движения 30+ дней (12):");
    expect(text).toContain("Старьё 1 — 2 шт");
    for (const hidden of ["Прибыль", "маржа", "Топ-5", "Заморожено"]) expect(text).not.toContain(hidden);
  });

  it("часть товаров без себестоимости: сумма с пометкой; нет замороженных денег — строки нет; нет «лежачих» — блока нет", () => {
    const partial = renderMorningForRole({ snapshot: { ...base, dormant: { ...base.dormant!, frozenUnknown: 3 } }, role: "OWNER", locale: "ru" })!;
    expect(partial).toContain(`Заморожено в остатках: 500${NBSP}000${NBSP}сум (без товаров с неизвестной ценой: 3)`);
    const none = renderMorningForRole({ snapshot: { ...base, dormant: { count: 4, items: base.dormant!.items.slice(0, 4), frozen: "0.00", frozenUnknown: 4 } }, role: "OWNER", locale: "ru" })!;
    expect(none).toContain("Без движения 30+ дней (4):");
    expect(none).not.toContain("Заморожено");
    expect(renderMorningForRole({ snapshot: { ...base, dormant: { count: 0, items: [], frozen: "0.00", frozenUnknown: 0 } }, role: "OWNER", locale: "ru" })).not.toContain("Без движения");
  });

  it("узбекский текст; сравнение со снижением и без прошлой недели; пустой день и роли без денег — null", () => {
    const uz = renderMorningForRole({ snapshot: base, role: "OWNER", locale: "uz-Latn" })!;
    expect(uz).toContain("Kecha natijalari");
    expect(uz).toContain("30+ kun harakatsiz (12):");
    expect(uz).toContain("Foyda bo‘yicha eng yaxshi 5 ta:");
    expect(uz).toContain("Qoldiqlarda qotib qolgan:");

    const down = renderMorningForRole({ snapshot: { ...base, revenue: "400000.00" }, role: "OWNER", locale: "ru" })!;
    expect(down).toContain(": −50% (было");
    const noPrev = renderMorningForRole({ snapshot: { ...base, prevWeek: { date: "2026-10-31", salesCount: 0, revenue: "0.00" } }, role: "OWNER", locale: "ru" })!;
    expect(noPrev).not.toContain("К тому же дню прошлой недели");

    const empty = { ...base, salesCount: 0, revenue: "0.00", cash: "0.00", card: "0.00" };
    expect(renderMorningForRole({ snapshot: empty, role: "OWNER", locale: "ru" })).toBeNull(); // даже при «лежачих» товарах
    expect(renderMorningForRole({ snapshot: { ...empty, refundsCount: 1, refundsTotal: "5000.00" }, role: "OWNER", locale: "ru" })).toContain("Возвраты: 1");
    for (const role of ["STOREKEEPER", "CASHIER"] as const) expect(renderMorningForRole({ snapshot: base, role, locale: "ru" })).toBeNull();
  });
});

describe("утренняя закупка: текст по ролям и набор сообщений", () => {
  const buy: BuySnapshot = {
    storeName: "Барака",
    reportDate: "2026-11-07",
    generatedAt: "2026-11-08T04:00:00.000Z",
    forecast: {
      enough: true,
      operatingDays: 5,
      items: [{ productId: "a", name: "Молоко", unitCode: "pcs", stock: "10.000", daysLeft: "1.67", level: "critical", suggest: "32.000", cost: "32000.00", weekendBoost: null }],
    },
  };

  it("владелец видит стоимость, администратор и кладовщик — нет; нечего закупать и кассир — null", () => {
    const owner = renderMorningBuy({ snapshot: buy, role: "OWNER", locale: "ru" })!;
    expect(owner).toContain("Закупка · Барака (данные на 09:00)");
    expect(owner).toContain("Молоко: купить 32 шт, хватает на 1 дн.");
    expect(owner).toContain(`≈ 32${NBSP}000${NBSP}сум`);
    for (const role of ["ADMIN", "STOREKEEPER"] as const) {
      const text = renderMorningBuy({ snapshot: buy, role, locale: "ru" })!;
      expect(text).toContain("Молоко: купить 32 шт");
      expect(text).not.toContain("≈");
    }
    expect(renderMorningBuy({ snapshot: { ...buy, forecast: { ...buy.forecast, items: [] } }, role: "OWNER", locale: "ru" })).toBeNull();
    expect(renderMorningBuy({ snapshot: buy, role: "CASHIER", locale: "ru" })).toBeNull();
    expect(renderMorningBuy({ snapshot: buy, role: "OWNER", locale: "uz-Latn" })).toContain("Xarid · Барака");
  });

  it("кто что получает: владелец и администратор — сводку и закупку, кладовщик — только закупку; до 09:00 — ничего", () => {
    const at = (iso: string) => new Date(`${iso}+05:00`);
    expect(morningSlots(at("2026-11-08T09:00"), "OWNER").map((s) => s.kind)).toEqual(["MORNING", "MORNING_BUY"]);
    expect(morningSlots(at("2026-11-08T09:00"), "ADMIN").map((s) => s.kind)).toEqual(["MORNING", "MORNING_BUY"]);
    expect(morningSlots(at("2026-11-08T09:00"), "STOREKEEPER").map((s) => s.kind)).toEqual(["MORNING_BUY"]);
    expect(morningSlots(at("2026-11-08T08:59"), "OWNER")).toEqual([]);
  });
});
