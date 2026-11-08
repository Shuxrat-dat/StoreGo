import { addDays, dueMorning, dueSlot, MORNING_MINUTES, tashkentClock } from "@/modules/notifications/schedule";

// Ташкент — UTC+5 круглый год. Запись «+05:00» в тестах — время по Ташкенту.
const at = (iso: string) => new Date(`${iso}+05:00`);

describe("часы Ташкента", () => {
  it("дата, минуты и день недели считаются по Asia/Tashkent, а не по UTC", () => {
    expect(tashkentClock(new Date("2026-10-22T17:00:00Z"))).toEqual({ date: "2026-10-22", minutes: 1320, weekday: 4 });
    // 19:30 UTC — уже полночь с половиной следующего дня в Ташкенте.
    expect(tashkentClock(new Date("2026-10-22T19:30:00Z"))).toEqual({ date: "2026-10-23", minutes: 30, weekday: 5 });
    expect(tashkentClock(new Date("2026-10-25T00:00:00Z"))).toMatchObject({ date: "2026-10-25", minutes: 300, weekday: 7 });
    expect(tashkentClock(new Date("2026-10-26T00:00:00Z")).weekday).toBe(1);
  });

  it("addDays: границы месяцев, года и високосный год", () => {
    expect(addDays("2026-10-31", 1)).toBe("2026-11-01");
    expect(addDays("2026-01-01", -1)).toBe("2025-12-31");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2026-10-25", -6)).toBe("2026-10-19");
    expect(addDays("2026-10-22", 0)).toBe("2026-10-22");
  });
});

describe("утренняя сводка: когда пора", () => {
  it("с 09:00 по Ташкенту и до конца суток, всегда за вчерашний день; раньше — нет", () => {
    expect(MORNING_MINUTES).toBe(540);
    expect(dueMorning(at("2026-10-22T08:59"))).toBeNull();
    const slot = { kind: "MORNING", reportDay: "2026-10-21", periodStart: "2026-10-21", slotMinutes: 540 };
    expect(dueMorning(at("2026-10-22T09:00"))).toEqual(slot);
    expect(dueMorning(at("2026-10-22T23:59"))).toEqual(slot);
    // Граница месяца и часовой пояс: 20:00 UTC уже следующий день в Ташкенте.
    expect(dueMorning(new Date("2026-10-31T19:30:00Z"))).toBeNull(); // 00:30 по Ташкенту, 01.11
    expect(dueMorning(new Date("2026-11-01T04:00:00Z"))).toMatchObject({ reportDay: "2026-10-31" }); // 09:00 по Ташкенту, 01.11
  });
});

describe("когда пора отправлять", () => {
  const daily2200 = { mode: "DAILY", minutes: 1320, weeklyDay: 7 };

  it("ежедневно в 22:00: до времени нет, с 22:00 до конца суток есть, после полуночи снова нет", () => {
    expect(dueSlot(at("2026-10-22T21:59:00"), daily2200)).toBeNull();
    const slot = dueSlot(at("2026-10-22T22:00:00"), daily2200);
    expect(slot).toEqual({ kind: "DAILY", reportDay: "2026-10-22", periodStart: "2026-10-22", slotMinutes: 1320 });
    expect(dueSlot(at("2026-10-22T23:59:00"), daily2200)).toEqual(slot);
    expect(dueSlot(at("2026-10-23T00:00:00"), daily2200)).toBeNull();
  });

  it("время считается по Ташкенту: 20:00 UTC — это уже следующая ночь, 22:00 ещё не наступило", () => {
    expect(dueSlot(new Date("2026-10-22T16:59:00Z"), daily2200)).toBeNull();
    expect(dueSlot(new Date("2026-10-22T17:00:00Z"), daily2200)?.reportDay).toBe("2026-10-22");
    expect(dueSlot(new Date("2026-10-22T20:00:00Z"), daily2200)).toBeNull();
  });

  it("утреннее время (до 12:00) — отчёт за вчера; с 12:00 — за сегодня", () => {
    const morning = { mode: "DAILY", minutes: 9 * 60, weeklyDay: 7 };
    expect(dueSlot(at("2026-10-22T08:55:00"), morning)).toBeNull();
    expect(dueSlot(at("2026-10-22T09:00:00"), morning)).toMatchObject({ reportDay: "2026-10-21", periodStart: "2026-10-21" });
    expect(dueSlot(at("2026-10-22T11:55:00"), { ...morning, minutes: 11 * 60 + 55 })?.reportDay).toBe("2026-10-21");
    expect(dueSlot(at("2026-10-22T12:00:00"), { ...morning, minutes: 12 * 60 })?.reportDay).toBe("2026-10-22");
    // Ровно полночь: отчёт за вчерашний день, идёт сразу после наступления суток.
    expect(dueSlot(at("2026-10-23T00:00:00"), { ...morning, minutes: 0 })?.reportDay).toBe("2026-10-22");
  });

  it("раз в неделю: только в выбранный день; период — 7 дней, заканчивающихся днём отчёта", () => {
    const sunday = { mode: "WEEKLY", minutes: 1320, weeklyDay: 7 };
    expect(dueSlot(at("2026-10-24T22:30:00"), sunday)).toBeNull(); // суббота
    expect(dueSlot(at("2026-10-25T21:00:00"), sunday)).toBeNull(); // воскресенье до времени
    expect(dueSlot(at("2026-10-25T22:00:00"), sunday)).toEqual({ kind: "WEEKLY", reportDay: "2026-10-25", periodStart: "2026-10-19", slotMinutes: 1320 });
    expect(dueSlot(at("2026-10-26T22:30:00"), sunday)).toBeNull(); // понедельник

    const mondayMorning = { mode: "WEEKLY", minutes: 9 * 60, weeklyDay: 1 };
    expect(dueSlot(at("2026-10-26T09:00:00"), mondayMorning)).toEqual({ kind: "WEEKLY", reportDay: "2026-10-25", periodStart: "2026-10-19", slotMinutes: 540 });
  });

  it("«после закрытия смены» и неизвестные режимы расписанием не обслуживаются", () => {
    expect(dueSlot(at("2026-10-22T23:00:00"), { mode: "SHIFT_CLOSE", minutes: 0, weeklyDay: 1 })).toBeNull();
    expect(dueSlot(at("2026-10-22T23:00:00"), { mode: "HOURLY", minutes: 0, weeklyDay: 1 })).toBeNull();
  });
});
