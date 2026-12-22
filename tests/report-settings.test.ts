import { renderReportForRole, type DailyReportSnapshot } from "@/modules/notifications/report";
import {
  allowedTypesForRole,
  DEFAULT_SETTINGS,
  formatMinutes,
  normalizeTypes,
  parseTime,
  REPORT_TYPES,
  reportSettingsSchema,
  settingsFromRow,
  shiftMinutes,
  sortTypes,
  toggleType,
} from "@/modules/notifications/settings";

const NBSP = " ";

describe("настройки отчётов: значения и проверка", () => {
  it("по умолчанию: основные блоки и топ товаров, ежедневно, 22:00, воскресенье; кассиры и прибыль — вручную", () => {
    expect(DEFAULT_SETTINGS).toEqual({ types: ["sales", "payments", "refunds", "top_products", "low_stock"], mode: "DAILY", minutes: 1320, weeklyDay: 7, morning: true, events: ["refund", "shift_open", "low_stock", "price_change", "manual_price", "stocktake", "write_off"] });
    expect(formatMinutes(DEFAULT_SETTINGS.minutes)).toBe("22:00");
  });

  it("схема принимает допустимое и отвергает лишнее", () => {
    expect(reportSettingsSchema.safeParse({ types: ["sales"], mode: "WEEKLY", minutes: 90, weeklyDay: 1 }).success).toBe(true);
    expect(reportSettingsSchema.safeParse({}).success).toBe(true);
    for (const bad of [
      { types: [] },
      { types: ["zzz"] },
      { types: Array(8).fill("sales") },
      { mode: "HOURLY" },
      { minutes: 1337 },
      { minutes: -5 },
      { minutes: 1440 },
      { minutes: 10.5 },
      { weeklyDay: 0 },
      { weeklyDay: 8 },
      { isAdmin: true },
    ]) {
      expect(reportSettingsSchema.safeParse(bad).success).toBe(false);
    }
  });
});

describe("настройки отчётов: блоки и роли", () => {
  it("sortTypes: канонический порядок, без повторов и неизвестного", () => {
    expect(sortTypes(["low_stock", "sales", "zzz", "sales"])).toEqual(["sales", "low_stock"]);
  });

  it("прибыль доступна только владельцу; администратору — всё остальное", () => {
    expect(allowedTypesForRole("OWNER")).toEqual([...REPORT_TYPES]);
    expect(allowedTypesForRole("ADMIN")).not.toContain("profit");
    expect(allowedTypesForRole("ADMIN")).toContain("cashiers");
    expect(normalizeTypes(["profit", "sales"], "ADMIN")).toEqual(["sales"]);
    expect(normalizeTypes(["profit"], "ADMIN")).toEqual(["sales", "payments", "refunds", "top_products", "low_stock"]);
  });

  it("кладовщику доступно только «мало товара» при любом выборе", () => {
    expect(allowedTypesForRole("STOREKEEPER")).toEqual(["low_stock"]);
    expect(normalizeTypes(["sales", "payments"], "STOREKEEPER")).toEqual(["low_stock"]);
    expect(normalizeTypes([], "OWNER")).toEqual(DEFAULT_SETTINGS.types);
    expect(normalizeTypes([], "STOREKEEPER")).toEqual(["low_stock"]);
    expect(toggleType(["low_stock"], "sales", "STOREKEEPER")).toEqual(["low_stock"]);
  });

  it("переключатель: добавляет, убирает, но последний блок не снимается", () => {
    expect(toggleType(["sales", "payments"], "payments")).toEqual(["sales"]);
    expect(toggleType(["sales"], "sales")).toEqual(["sales"]);
    expect(toggleType(["sales"], "low_stock")).toEqual(["sales", "low_stock"]);
  });

  it("settingsFromRow подменяет испорченные значения значениями по умолчанию", () => {
    const row = { reportTypes: ["nonsense"], scheduleMode: "???", sendMinutes: 99999, weeklyDay: 42 };
    expect(settingsFromRow(row, "OWNER")).toEqual(DEFAULT_SETTINGS);
  });
});

describe("настройки отчётов: время", () => {
  it("сдвиг по кругу суток", () => {
    expect(shiftMinutes(1320, 60)).toBe(1380);
    expect(shiftMinutes(1380, 60)).toBe(0);
    expect(shiftMinutes(1410, 60)).toBe(30);
    expect(shiftMinutes(0, -30)).toBe(1410);
    expect(shiftMinutes(30, -60)).toBe(1410);
  });

  it("форматирование и разбор ЧЧ:ММ с шагом 5 минут", () => {
    expect(formatMinutes(0)).toBe("00:00");
    expect(formatMinutes(1439 - 4)).toBe("23:55");
    expect(parseTime("22:30")).toBe(1350);
    expect(parseTime("7:05")).toBe(425);
    expect(parseTime("24:00")).toBeNull();
    expect(parseTime("22:07")).toBeNull();
    expect(parseTime("22:60")).toBeNull();
    expect(parseTime("abc")).toBeNull();
  });
});

describe("отчёт собирается из выбранных блоков", () => {
  const snapshot: DailyReportSnapshot = {
    version: 1,
    storeName: "Барака",
    reportDate: "2026-10-22",
    generatedAt: "2026-10-22T10:00:00.000Z",
    salesCount: 3,
    revenue: "45000.00",
    cash: "30000.00",
    card: "15000.00",
    refundsCount: 1,
    refundsTotal: "5000.00",
    lowStock: [{ productId: "p1", name: "Молоко", unitCode: "pcs", qty: "17.000", minStock: "30.000" }],
  };
  const render = (types: Parameters<typeof renderReportForRole>[0]["types"], role: "OWNER" | "ADMIN" | "STOREKEEPER" = "OWNER") =>
    renderReportForRole({ snapshot, role, locale: "ru", types });

  it("без выбора — всё, как раньше", () => {
    const text = render(undefined)!;
    for (const part of ["Продаж: 3", `45${NBSP}000`, "Наличные", "Карта", "Возвраты: 1", "Мало товара (1)", "Молоко"]) expect(text).toContain(part);
  });

  it("только оплаты: ни выручки, ни остатков", () => {
    const text = render(["payments"])!;
    expect(text).toContain("Наличные");
    expect(text).toContain("Карта");
    expect(text).not.toContain("Выручка");
    expect(text).not.toContain("Продаж:");
    expect(text).not.toContain("Молоко");
    expect(text).not.toContain("Возвраты");
  });

  it("только продажи и только возвраты; возвратов не было — не пустой заголовок", () => {
    expect(render(["sales"])).toContain("Выручка");
    expect(render(["sales"])).not.toContain("Наличные");
    expect(render(["refunds"])).toContain("Возвраты: 1");
    const none = renderReportForRole({ snapshot: { ...snapshot, refundsCount: undefined, refundsTotal: undefined }, role: "OWNER", locale: "ru", types: ["refunds"] })!;
    expect(none).toContain("Возвраты: нет");
  });

  it("кладовщик: деньги недоступны даже при выборе блоков; без «мало» — ничего", () => {
    const text = render(["sales", "payments", "low_stock"], "STOREKEEPER")!;
    expect(text).toContain("Молоко");
    expect(text).not.toContain("Наличные");
    expect(text).not.toContain("Выручка");
    expect(render(["sales"], "STOREKEEPER")).toBeNull();
  });

  it("узбекский вариант собирается по тем же правилам", () => {
    const text = renderReportForRole({ snapshot, role: "ADMIN", locale: "uz-Latn", types: ["sales"] })!;
    expect(text).toContain("Tushum:");
    expect(text).not.toContain("Naqd");
  });
});
