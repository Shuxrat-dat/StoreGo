import { formatMoney, groupThousands } from "@/lib/format";
import { caretFor, cleanMoneyInput, countSignificant, formatMoneyInput, removeSignificantAt } from "@/lib/money-input";
import { money } from "@/components/kassa/cart";

describe("разряды через пробел при показе", () => {
  it("groupThousands и formatMoney: неразрывный пробел", () => {
    expect(groupThousands("0")).toBe("0");
    expect(groupThousands("999")).toBe("999");
    expect(groupThousands("1000")).toBe("1\u00a0000");
    expect(groupThousands("1250000")).toBe("1\u00a0250\u00a0000");
    expect(groupThousands("1250000", " ")).toBe("1 250 000");
    expect(formatMoney("1250000.00", "сум")).toBe("1\u00a0250\u00a0000\u00a0сум");
    expect(formatMoney("18000.50", "сум")).toBe("18\u00a0000,50\u00a0сум");
  });

  it("money() кассы тоже с неразрывным пробелом", () => {
    expect(money(BigInt(98000))).toBe("98\u00a0000");
    expect(money(5)).toBe("5");
    expect(money(BigInt(1250000))).toBe("1\u00a0250\u00a0000");
  });
});

describe("очистка набранного и вставленного", () => {
  it("цифры, пробелы и разделители", () => {
    expect(cleanMoneyInput("1250000", 2)).toBe("1250000");
    expect(cleanMoneyInput("1 250 000", 2)).toBe("1250000");
    expect(cleanMoneyInput("1\u00a0250\u00a0000 сум", 2)).toBe("1250000");
    expect(cleanMoneyInput("18 000,5", 2)).toBe("18000.5");
    expect(cleanMoneyInput("18000.50", 2)).toBe("18000.50");
    expect(cleanMoneyInput("abc", 2)).toBe("");
    expect(cleanMoneyInput("", 2)).toBe("");
  });

  it("не больше двух знаков после запятой, один разделитель, нет ведущих нулей", () => {
    expect(cleanMoneyInput("12,345", 2)).toBe("12.34");
    expect(cleanMoneyInput("1,2,3", 2)).toBe("1.23");
    expect(cleanMoneyInput("007", 2)).toBe("7");
    expect(cleanMoneyInput("0", 2)).toBe("0");
    expect(cleanMoneyInput(",5", 2)).toBe("0.5");
    expect(cleanMoneyInput("12,", 2)).toBe("12.");
  });

  it("целые суммы (decimals = 0): разделитель игнорируется", () => {
    expect(cleanMoneyInput("50 000,75", 0)).toBe("5000075");
    expect(cleanMoneyInput("50000", 0)).toBe("50000");
  });

  it("не длиннее 12 цифр целой части (как проверка на сервере)", () => {
    expect(cleanMoneyInput("1234567890123456", 2)).toBe("123456789012");
  });
});

describe("показ в поле", () => {
  it("разряды пробелом, запятая как десятичный знак", () => {
    expect(formatMoneyInput("1250000")).toBe("1 250 000");
    expect(formatMoneyInput("18000.5")).toBe("18 000,5");
    expect(formatMoneyInput("12.")).toBe("12,");
    expect(formatMoneyInput("0.5")).toBe("0,5");
    expect(formatMoneyInput("")).toBe("");
  });
});

describe("положение курсора при изменении разрядов", () => {
  it("считает значащие символы и возвращает позицию в новой строке", () => {
    expect(countSignificant("1 25")).toBe(3);
    // набираем 1000: после "1 000" курсор в конце
    expect(caretFor("1 000", countSignificant("1000"))).toBe(5);
    // курсор после "12" в "12 345" остаётся после двойки
    expect(caretFor("12 345", 2)).toBe(2);
    // после третьей цифры — за пробелом
    expect(caretFor("12 345", 3)).toBe(4);
    expect(caretFor("1 000", 0)).toBe(0);
    expect(caretFor("1 000", 99)).toBe(5);
  });

  it("удаление пробела удаляет соседнюю цифру", () => {
    expect(removeSignificantAt("1250", 0)).toBe("250");
    expect(removeSignificantAt("1250", 3)).toBe("125");
    expect(removeSignificantAt("1250", 9)).toBe("1250");
  });
});
