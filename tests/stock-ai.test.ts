import { extractWithGemini, ExtractError } from "@/modules/stock-ai/gemini";
import { detectFileKind } from "@/modules/stock-ai/schema";
import { parseTable } from "@/modules/stock-ai/table";
import { checkDocument, checkItem, parseNumber } from "@/modules/stock-ai/validate";

// AI-приёмка (AI1): чистая логика и разбор ответа Gemini. Сеть и база не используются, данные синтетические.
const item = (over: Partial<Parameters<typeof checkItem>[0]> = {}) => ({
  originalName: "Тест 1л", barcode: null, quantity: "12", unit: "шт", unitPrice: "5000", lineTotal: "60000", ...over,
});
const bytes = (...v: number[]) => new Uint8Array([...v, 0, 0, 0, 0]);

describe("AI-приёмка: тип файла по содержимому", () => {
  it("PDF, JPEG, PNG, XLSX распознаются по сигнатуре и расширению", () => {
    expect(detectFileKind("a.pdf", bytes(0x25, 0x50, 0x44, 0x46))).toBe("PDF");
    expect(detectFileKind("a.JPG", bytes(0xff, 0xd8, 0xff))).toBe("JPEG");
    expect(detectFileKind("a.png", bytes(0x89, 0x50, 0x4e, 0x47))).toBe("PNG");
    expect(detectFileKind("a.xlsx", bytes(0x50, 0x4b, 0x03, 0x04))).toBe("TABLE_XLSX");
  });
  it("переименованный файл и двоичный «csv» отклоняются", () => {
    expect(detectFileKind("a.pdf", bytes(0xff, 0xd8, 0xff))).toBeNull();
    expect(detectFileKind("a.exe", bytes(0x4d, 0x5a))).toBeNull();
    expect(detectFileKind("a.csv", new Uint8Array([0x41, 0x00, 0x42]))).toBeNull();
    expect(detectFileKind("a.csv", new TextEncoder().encode("name;qty\nx;1"))).toBe("TABLE_CSV");
  });
});

describe("AI-приёмка: проверка арифметики", () => {
  it("числа с пробелами и запятой читаются, мусор — null", () => {
    expect(parseNumber("1 200,50")?.toString()).toBe("1200.5");
    expect(parseNumber("abc")).toBeNull();
    expect(parseNumber(null)).toBeNull();
  });
  it("сходящаяся строка без предупреждений", () => {
    expect(checkItem(item())).toEqual([]);
  });
  it("количество × цена ≠ сумма, нет количества и цены, число не распознано", () => {
    expect(checkItem(item({ lineTotal: "70000" }))).toContain("LINE_TOTAL_MISMATCH");
    expect(checkItem(item({ quantity: null, unitPrice: null }))).toEqual(expect.arrayContaining(["NO_QTY", "NO_PRICE"]));
    expect(checkItem(item({ quantity: "12 коробок" }))).toContain("BAD_NUMBER");
    expect(checkItem(item({ quantity: "0" }))).toContain("NEGATIVE");
  });
  it("итог документа сверяется с суммой строк", () => {
    const doc = (total: string) => ({ documentNumber: null, documentDate: null, supplierName: null, totalAmount: total, items: [item(), item()] });
    expect(checkDocument(doc("120000"))).toEqual([]);
    expect(checkDocument(doc("100000"))).toEqual(["DOC_TOTAL_MISMATCH"]);
  });
});

describe("AI-приёмка: Excel/CSV без AI", () => {
  it("колонки находятся по русским названиям, пустые и безымянные строки пропускаются", async () => {
    const csv = "Накладная №5\n\nНаименование;Кол-во;Цена;Сумма\nМолоко 1л;10;9 000;90000\n;;;\nХлеб;5;3000;15000\n";
    const doc = await parseTable("TABLE_CSV", new TextEncoder().encode(csv));
    expect(doc.items.map((i) => i.originalName)).toEqual(["Молоко 1л", "Хлеб"]);
    expect(doc.items[0]).toMatchObject({ quantity: "10", unitPrice: "9 000", lineTotal: "90000" });
  });
  it("без колонок названия и количества — понятный код ошибки", async () => {
    await expect(parseTable("TABLE_CSV", new TextEncoder().encode("a;b\n1;2"))).rejects.toMatchObject({ code: "NO_COLUMNS" });
  });
});

describe("AI-приёмка: Gemini", () => {
  const original = { key: process.env.GEMINI_API_KEY, fetch: global.fetch };
  afterEach(() => {
    if (original.key === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = original.key;
    global.fetch = original.fetch;
  });
  const reply = (status: number, text?: unknown) =>
    (global.fetch = jest.fn(async () =>
      new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: typeof text === "string" ? text : JSON.stringify(text) }] } }] }), { status }),
    ) as unknown as typeof fetch);

  it("без ключа — GEMINI_NOT_CONFIGURED, сеть не вызывается", async () => {
    delete process.env.GEMINI_API_KEY;
    global.fetch = jest.fn() as unknown as typeof fetch;
    await expect(extractWithGemini("image/png", new Uint8Array([1]))).rejects.toMatchObject({ code: "GEMINI_NOT_CONFIGURED" });
    expect(global.fetch).not.toHaveBeenCalled();
  });
  it("корректный JSON разбирается, недостающие поля становятся null", async () => {
    process.env.GEMINI_API_KEY = "test-key";
    const fetchMock = reply(200, { supplierName: "ООО Тест", items: [{ originalName: "Сок 1л", quantity: "3" }] });
    const { doc } = await extractWithGemini("image/png", new Uint8Array([1]));
    expect(doc.supplierName).toBe("ООО Тест");
    expect(doc.items[0]).toMatchObject({ originalName: "Сок 1л", quantity: "3", unitPrice: null, barcode: null });
    // Ключ уходит только в заголовке, не в адресе.
    const [url, init] = (fetchMock as unknown as jest.Mock).mock.calls[0] as [string, RequestInit];
    expect(url).not.toContain("test-key");
    expect((init.headers as Record<string, string>)["x-goog-api-key"]).toBe("test-key");
  });
  it("лимит 429, ошибка сервера, мусор и пустой список дают свои коды", async () => {
    process.env.GEMINI_API_KEY = "test-key";
    const code = async () => (await extractWithGemini("image/png", new Uint8Array([1])).catch((e: ExtractError) => e)) as ExtractError;
    reply(429);
    expect((await code()).code).toBe("GEMINI_RATE_LIMIT");
    reply(500);
    expect((await code()).code).toBe("GEMINI_ERROR");
    reply(200, "не json");
    expect((await code()).code).toBe("GEMINI_BAD_RESPONSE");
    reply(200, { items: [] });
    expect((await code()).code).toBe("NO_ITEMS");
  });
});
