import { getReceiptPrintDetails } from "@/components/kassa/receipt-dialog";
import type { ReceiptView } from "@/components/kassa/sale-api";
import { messages } from "@/lib/i18n/messages";

const receipt: ReceiptView = {
  id: "s1",
  number: 7,
  createdAt: "2026-10-23T08:15:00.000Z",
  total: "25000.00",
  fiscalStatus: "NOT_FISCAL",
  items: [{ productId: "p1", name: "Молоко", unitCode: "pcs", qty: "2.000", unitPrice: "12500.00", lineTotal: "25000.00" }],
  payments: [{ method: "CASH", amount: "25000.00" }],
};

describe("повторная печать чека: тексты и данные", () => {
  const keys = ["pos.receipt.copy", "pos.receipt.close", "pos.recent.open", "pos.receipts.title", "pos.receipts.hint", "pos.receipts.button"] as const;
  const placeholders = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();

  it("тексты есть на обоих языках с одинаковыми подстановками", () => {
    for (const key of keys) {
      expect(messages.ru[key].trim()).not.toBe("");
      expect(messages["uz-Latn"][key].trim()).not.toBe("");
      expect(placeholders(messages["uz-Latn"][key])).toEqual(placeholders(messages.ru[key]));
    }
    expect(messages.ru["pos.receipt.copy"]).toBe("КОПИЯ ЧЕКА");
    expect(placeholders(messages.ru["pos.recent.open"])).toEqual(["{number}"]);
    expect(placeholders(messages.ru["pos.receipts.button"])).toEqual(["{count}"]);
  });

  it("чек из списка содержит всё нужное для печати: время по Ташкенту, оплату наличными; сдача неизвестна (0)", () => {
    const d = getReceiptPrintDetails(receipt, BigInt(0));
    expect(d.formattedDateTime).toContain("23.10.2026");
    expect(d.formattedDateTime).toContain("13:15");
    expect(d.cashPayment?.amount).toBe("25000.00");
    // Для копии «Принято» и «Сдача» не показываются, поэтому сдача 0 не превращается в выдуманную сумму.
    expect(d.receivedCash).toBe(BigInt(25000));
  });
});
