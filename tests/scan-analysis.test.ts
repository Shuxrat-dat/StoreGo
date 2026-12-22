import { feedKey, EMPTY_CAPTURE, SCAN_GAP_MS, SCAN_MIN_LENGTH } from "@/components/kassa/scan-capture";
import { buildReading, diagnose, hasValidCheckDigit, summarize, type FindingId, type TypedChar } from "@/components/scanner/scan-analysis";
import { scannerMessages } from "@/lib/i18n/scanner-messages";

// Набор знаков со сканера: символы через gap мс друг от друга, начиная с 0.
const typed = (text: string, gap: number): TypedChar[] => [...text].map((ch, i) => ({ ch, at: i * gap }));
const ids = (code: string, gap: number, terminator: "Enter" | "Tab" | "none" = "Enter") => diagnose(buildReading(typed(code, gap), terminator)).findings.map((f) => f.id);

describe("контрольная цифра EAN/UPC", () => {
  it("верные коды: EAN-13, EAN-8, UPC-A", () => {
    expect(hasValidCheckDigit("4006381333931")).toBe(true);
    expect(hasValidCheckDigit("96385074")).toBe(true);
    expect(hasValidCheckDigit("036000291452")).toBe(true);
  });

  it("неверная цифра, не цифры и другая длина — нет", () => {
    expect(hasValidCheckDigit("4006381333932")).toBe(false);
    expect(hasValidCheckDigit("40063813339A1")).toBe(false);
    expect(hasValidCheckDigit("12345")).toBe(false);
    expect(hasValidCheckDigit("")).toBe(false);
  });
});

describe("разбор нажатий в скан", () => {
  it("код, длина, среднее и наибольшее время между знаками", () => {
    const r = buildReading([{ ch: "1", at: 0 }, { ch: "2", at: 10 }, { ch: "3", at: 40 }], "Enter");
    expect(r).toEqual({ code: "123", length: 3, terminator: "Enter", avgGapMs: 20, maxGapMs: 30 });
    expect(buildReading([{ ch: "7", at: 5 }], "none")).toMatchObject({ length: 1, avgGapMs: 0, maxGapMs: 0 });
  });
});

describe("диагностика скана", () => {
  it("быстрый EAN-13 с Enter и верной цифрой — всё хорошо", () => {
    const d = diagnose(buildReading(typed("4006381333931", 8), "Enter"));
    expect(d.verdict).toBe("ok");
    expect(d.findings.map((f) => f.id)).toEqual(["terminatorOk", "fast", "formatEan"]);
  });

  it("Tab как завершение тоже подходит", () => {
    expect(diagnose(buildReading(typed("4006381333931", 8), "Tab")).verdict).toBe("ok");
  });

  it("без Enter/Tab — ошибка: касса не узнает, что код закончился", () => {
    const d = diagnose(buildReading(typed("4006381333931", 8), "none"));
    expect(d.verdict).toBe("error");
    expect(ids("4006381333931", 8, "none")).toContain("noTerminator");
  });

  it("медленный набор (как руками) — ошибка со значениями паузы и порога кассы", () => {
    const d = diagnose(buildReading(typed("4006381333931", 150), "Enter"));
    expect(d.verdict).toBe("error");
    expect(d.findings.find((f) => f.id === "slow")?.vars).toEqual({ max: 150, limit: SCAN_GAP_MS });
  });

  it("не латиница (раскладка Windows) — ошибка", () => {
    const d = diagnose(buildReading(typed("ЩЫЬЕШЬАЖ", 8), "Enter"));
    expect(d.verdict).toBe("error");
    expect(d.findings.map((f) => f.id)).toContain("layout");
  });

  it("слишком короткий код — ошибка; порог тот же, что у кассы", () => {
    const d = diagnose(buildReading(typed("123", 8), "Enter"));
    expect(d.findings.find((f) => f.id === "tooShort")?.vars).toEqual({ min: SCAN_MIN_LENGTH });
    expect(d.verdict).toBe("error");
  });

  it("неверная контрольная цифра — только замечание, не ошибка", () => {
    const d = diagnose(buildReading(typed("4006381333932", 8), "Enter"));
    expect(d.verdict).toBe("warn");
    expect(d.findings.map((f) => f.id)).toContain("formatEanBad");
  });

  it("весовая этикетка (EAN-13 с 2 в начале) и буквенно-цифровой код распознаются", () => {
    expect(ids("2112345006805", 8)).toContain("weightLabel");
    expect(ids("AB-12345", 8)).toContain("formatOther");
    expect(ids("12345678901", 8)).toContain("formatOther");
  });
});

describe("согласие с кассой", () => {
  // Вердикт «ок» не должен расходиться с тем, что делает касса: прогоняем те же знаки через ловушку кассы.
  function kassaCode(text: string, gap: number, end: string | null): string | undefined {
    let state = EMPTY_CAPTURE;
    let now = 1000;
    for (const ch of text) {
      state = feedKey(state, { key: ch, ctrl: false, alt: false, meta: false }, now).state;
      now += gap;
    }
    return end ? feedKey(state, { key: end, ctrl: false, alt: false, meta: false }, now).code : undefined;
  }

  it("быстрый скан с Enter: и мастер, и касса принимают", () => {
    expect(diagnose(buildReading(typed("4006381333931", 8), "Enter")).verdict).toBe("ok");
    expect(kassaCode("4006381333931", 8, "Enter")).toBe("4006381333931");
  });

  it("медленный скан: и мастер ругается, и касса его теряет", () => {
    expect(diagnose(buildReading(typed("4006381333931", 150), "Enter")).verdict).toBe("error");
    expect(kassaCode("4006381333931", 150, "Enter")).toBeUndefined();
  });

  it("без завершения: и мастер ругается, и касса не получает код", () => {
    expect(diagnose(buildReading(typed("4006381333931", 8), "none")).verdict).toBe("error");
    expect(kassaCode("4006381333931", 8, null)).toBeUndefined();
  });
});

describe("итог по нескольким сканам", () => {
  const good = buildReading(typed("4006381333931", 8), "Enter");
  const bad = buildReading(typed("4006381333931", 8), "none");
  const warn = buildReading(typed("4006381333932", 8), "Enter");

  it("пока меньше трёх — ожидание; три хороших — ок; одна ошибка среди последних трёх — ошибка; замечание — warn", () => {
    expect(summarize([good, good])).toEqual({ verdict: "pending", count: 2 });
    expect(summarize([good, good, good])).toEqual({ verdict: "ok", count: 3 });
    expect(summarize([good, bad, good])).toEqual({ verdict: "error", count: 3 });
    expect(summarize([good, warn, good])).toEqual({ verdict: "warn", count: 3 });
    // Старая ошибка за пределами последних трёх не мешает.
    expect(summarize([good, good, good, bad])).toEqual({ verdict: "ok", count: 4 });
  });
});

describe("словарь мастера сканера", () => {
  it("ru и uz-Latn: одинаковые ключи и подстановки; на каждый вывод диагностики есть текст", () => {
    const ru = scannerMessages.ru as Record<string, string>;
    const uz = scannerMessages["uz-Latn"] as Record<string, string>;
    const vars = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();
    expect(Object.keys(uz).sort()).toEqual(Object.keys(ru).sort());
    for (const key of Object.keys(ru)) expect(vars(uz[key])).toEqual(vars(ru[key]));
    const all: FindingId[] = ["terminatorOk", "noTerminator", "fast", "slow", "tooShort", "layout", "formatEan", "formatEanBad", "formatOther", "weightLabel"];
    for (const id of all) expect(ru[`f.${id}`]).toBeTruthy();
  });
});
