import { parseConflict, pickRegister, type RegisterOption } from "@/components/kassa/shift-api";
import { messages } from "@/lib/i18n/messages";

const free = (id: string, name = id): RegisterOption => ({ id, name, busy: null });
const busy = (id: string, mine = false): RegisterOption => ({ id, name: id, busy: { cashierName: "Слава", openedAt: "2026-10-23T05:37:00.000Z", mine } });

describe("выбор кассы в окне «Открыть смену»", () => {
  it("выбранная свободная касса остаётся; занятая заменяется первой свободной", () => {
    expect(pickRegister([free("a"), free("b")], "b")).toBe("b");
    expect(pickRegister([free("a"), free("b")], "")).toBe("a");
    expect(pickRegister([busy("a"), free("b"), free("c")], "a")).toBe("b");
    expect(pickRegister([busy("a"), free("b"), free("c")], "c")).toBe("c");
  });

  it("все кассы заняты или касс нет — пустой выбор", () => {
    expect(pickRegister([busy("a"), busy("b", true)], "a")).toBe("");
    expect(pickRegister([], "x")).toBe("");
  });
});

describe("причина отказа из ответа сервера", () => {
  it("разбирает известные причины", () => {
    expect(parseConflict({ reason: "REGISTER_BUSY", registerName: "Kassa 1", cashierName: "Слава", openedAt: "2026-10-23T05:37:00.000Z" })).toEqual({
      reason: "REGISTER_BUSY",
      registerName: "Kassa 1",
      cashierName: "Слава",
      openedAt: "2026-10-23T05:37:00.000Z",
    });
    expect(parseConflict({ reason: "OWN_SHIFT_OPEN", registerName: "Kassa 1", openedAt: "x" })).toEqual({ reason: "OWN_SHIFT_OPEN", registerName: "Kassa 1", openedAt: "x" });
    expect(parseConflict({ reason: "RETRY" })).toEqual({ reason: "RETRY" });
  });

  it("мусор и неполные данные не ломают окно", () => {
    expect(parseConflict(undefined)).toBeUndefined();
    expect(parseConflict(null)).toBeUndefined();
    expect(parseConflict("REGISTER_BUSY")).toBeUndefined();
    expect(parseConflict({ reason: "HACK" })).toBeUndefined();
    expect(parseConflict({ reason: "REGISTER_BUSY", cashierName: 5 })).toEqual({ reason: "REGISTER_BUSY", registerName: "", cashierName: "", openedAt: "" });
  });
});

describe("тексты окна смены (ru и uz-Latn)", () => {
  const keys = ["pos.shift.error.registerBusy", "pos.shift.error.ownOpen", "pos.shift.registerBusyOption", "pos.shift.allBusy"] as const;
  const placeholders = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();

  it("все ключи есть в обоих языках с одинаковыми подстановками", () => {
    for (const key of keys) {
      const ru = messages.ru[key];
      const uz = messages["uz-Latn"][key];
      expect(ru.trim()).not.toBe("");
      expect(uz.trim()).not.toBe("");
      expect(placeholders(uz)).toEqual(placeholders(ru));
    }
    expect(placeholders(messages.ru["pos.shift.error.registerBusy"])).toEqual(["{cashier}", "{register}", "{time}"]);
  });
});
