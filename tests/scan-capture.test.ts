import { EMPTY_CAPTURE, SCAN_GAP_MS, feedKey, isEditableTarget, type CaptureState } from "@/components/kassa/scan-capture";

const key = (k: string, mods: Partial<{ ctrl: boolean; alt: boolean; meta: boolean }> = {}) => ({ key: k, ctrl: false, alt: false, meta: false, ...mods });

// Прогоняет строку как серию нажатий с одинаковой паузой; возвращает итог последнего шага.
function type(text: string, gap: number, startAt = 1000, state: CaptureState = EMPTY_CAPTURE) {
  let now = startAt;
  let result = { state, consume: false } as ReturnType<typeof feedKey>;
  for (const ch of text) {
    result = feedKey(result.state, key(ch), now);
    now += gap;
  }
  return { result, next: now };
}

describe("ловля скана на экране кассы", () => {
  it("быстрая серия + Enter — это скан", () => {
    const { result, next } = type("4780009990011", 10);
    const end = feedKey(result.state, key("Enter"), next);
    expect(end.code).toBe("4780009990011");
    expect(end.consume).toBe(true);
    expect(end.state).toEqual(EMPTY_CAPTURE);
  });

  it("суффикс Tab тоже завершает скан", () => {
    const { result, next } = type("4780009990028", 5);
    const end = feedKey(result.state, key("Tab"), next);
    expect(end.code).toBe("4780009990028");
    expect(end.consume).toBe(true);
  });

  it("Bluetooth-сканер с паузами до порога тоже скан", () => {
    const { result, next } = type("123456789", SCAN_GAP_MS - 1);
    expect(feedKey(result.state, key("Enter"), next).code).toBe("123456789");
  });

  it("медленный ручной набор — не скан", () => {
    const { result, next } = type("12345678", SCAN_GAP_MS + 150);
    const end = feedKey(result.state, key("Enter"), next);
    expect(end.code).toBeUndefined();
    expect(end.consume).toBe(false);
  });

  it("слишком короткий код и пустой Enter не считаются сканом и Enter не гасится", () => {
    const { result, next } = type("123", 10);
    const short = feedKey(result.state, key("Enter"), next);
    expect(short.code).toBeUndefined();
    expect(short.consume).toBe(false);
    const empty = feedKey(EMPTY_CAPTURE, key("Enter"), 5000);
    expect(empty.code).toBeUndefined();
    expect(empty.consume).toBe(false);
  });

  it("после паузы старый набор отбрасывается: считается только свежая серия", () => {
    const first = type("999", 10, 1000);
    const second = type("4780009990035", 10, 1000 + 5000, first.result.state);
    expect(feedKey(second.result.state, key("Enter"), second.next).code).toBe("4780009990035");
  });

  it("Shift и другие служебные клавиши серию не рвут (заглавные буквы кода)", () => {
    let r = feedKey(EMPTY_CAPTURE, key("A"), 1000);
    r = feedKey(r.state, key("Shift"), 1005);
    r = feedKey(r.state, key("B"), 1010);
    r = feedKey(r.state, key("1"), 1015);
    r = feedKey(r.state, key("2"), 1020);
    expect(feedKey(r.state, key("Enter"), 1025).code).toBe("AB12");
  });

  it("сочетания с Ctrl/Alt/Meta сбрасывают набор и не попадают в код", () => {
    const { result, next } = type("4780", 5);
    const reset = feedKey(result.state, key("v", { ctrl: true }), next);
    expect(reset.state).toEqual(EMPTY_CAPTURE);
    expect(feedKey(reset.state, key("Enter"), next + 5).code).toBeUndefined();
  });

  it("длинная серия обрезается до предела", () => {
    const { result, next } = type("1".repeat(200), 1);
    expect(feedKey(result.state, key("Enter"), next).code).toHaveLength(64);
  });

  it("поля ввода распознаются, кнопки и страница — нет", () => {
    expect(isEditableTarget({ tagName: "INPUT" })).toBe(true);
    expect(isEditableTarget({ tagName: "textarea" })).toBe(true);
    expect(isEditableTarget({ tagName: "DIV", isContentEditable: true })).toBe(true);
    expect(isEditableTarget({ tagName: "BUTTON" })).toBe(false);
    expect(isEditableTarget(null)).toBe(false);
  });
});
