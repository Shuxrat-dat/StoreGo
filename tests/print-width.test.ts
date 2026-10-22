import { DEFAULT_PRINT_WIDTH, loadPrintWidth, parsePrintWidth, PRINT_WIDTH_KEY, savePrintWidth } from "@/components/kassa/print-width";

function fakeStorage(initial: Record<string, string> = {}) {
  const data = { ...initial };
  return {
    data,
    getItem: (k: string) => (k in data ? data[k] : null),
    setItem: (k: string, v: string) => {
      data[k] = v;
    },
  };
}

describe("ширина ленты чека", () => {
  it("по умолчанию 80 мм; принимает только 58 и 80", () => {
    expect(DEFAULT_PRINT_WIDTH).toBe("80");
    expect(parsePrintWidth("58")).toBe("58");
    expect(parsePrintWidth("80")).toBe("80");
    expect(parsePrintWidth("100")).toBe("80");
    expect(parsePrintWidth(null)).toBe("80");
    expect(parsePrintWidth(undefined)).toBe("80");
  });

  it("сохраняется и читается из хранилища", () => {
    const storage = fakeStorage();
    expect(loadPrintWidth(storage)).toBe("80");
    savePrintWidth("58", storage);
    expect(storage.data[PRINT_WIDTH_KEY]).toBe("58");
    expect(loadPrintWidth(storage)).toBe("58");
  });

  it("мусор в хранилище игнорируется", () => {
    expect(loadPrintWidth(fakeStorage({ [PRINT_WIDTH_KEY]: "abc" }))).toBe("80");
  });

  it("если хранилище недоступно или бросает ошибку — работаем с умолчанием, без падения", () => {
    const broken = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    };
    expect(loadPrintWidth(broken)).toBe("80");
    expect(() => savePrintWidth("58", broken)).not.toThrow();
    // в тестовой среде (node) window нет вовсе
    expect(loadPrintWidth()).toBe("80");
    expect(() => savePrintWidth("58")).not.toThrow();
  });
});
