import { getReceiptPrintDetails } from "@/components/kassa/receipt-dialog";
import type { ReceiptView } from "@/components/kassa/sale-api";
import { formatDateTime } from "@/components/kassa/time";
import { formatMoney } from "@/lib/format";
import { translate } from "@/lib/i18n/messages";

describe("T13: печать нефискального чека (ReceiptDialog)", () => {
  const sampleReceipt: ReceiptView = {
    id: "11111111-2222-3333-4444-555555555555",
    number: 42,
    createdAt: "2026-10-21T11:00:00.000Z",
    total: "34100.00",
    fiscalStatus: "NOT_FISCAL",
    items: [
      {
        productId: "p1",
        name: "Хлеб лепешка",
        unitCode: "pcs",
        qty: "2.000",
        unitPrice: "4000.00",
        lineTotal: "8000.00",
      },
      {
        productId: "p2",
        name: "Яблоки Симиренко",
        unitCode: "kg",
        qty: "1.450",
        unitPrice: "18000.00",
        lineTotal: "26100.00",
      },
    ],
    payments: [{ method: "CASH", amount: "34100.00" }],
  };

  describe("дата и время чека", () => {
    it("formatDateTime выводит календарную дату и время по Asia/Tashkent", () => {
      // 11:00 UTC = 16:00 в Ташкенте (UTC+5)
      expect(formatDateTime("2026-10-21T11:00:00.000Z")).toBe("21.10.2026, 16:00");
      expect(formatDateTime("2026-10-21T05:30:00.000Z")).toBe("21.10.2026, 10:30");
    });

    it("getReceiptPrintDetails включает форматированные дату и время", () => {
      const details = getReceiptPrintDetails(sampleReceipt, BigInt(0));
      expect(details.formattedDateTime).toBe("21.10.2026, 16:00");
    });
  });

  describe("getReceiptPrintDetails (расчёт наличности и сдачи)", () => {
    it("оплата наличными без сдачи: принято = сумме оплаты", () => {
      const { cashPayment, cashAmount, receivedCash } = getReceiptPrintDetails(sampleReceipt, BigInt(0));
      expect(cashPayment).toBeDefined();
      expect(cashAmount).toBe(BigInt(34100));
      expect(receivedCash).toBe(BigInt(34100));
    });

    it("оплата наличными со сдачей: принято = сумма чека + сдача", () => {
      // Сумма чека 34 100, дали купюру 50 000, сдача 15 900
      const change = BigInt(15900);
      const { cashPayment, cashAmount, receivedCash } = getReceiptPrintDetails(sampleReceipt, change);
      expect(cashPayment).toBeDefined();
      expect(cashAmount).toBe(BigInt(34100));
      expect(receivedCash).toBe(BigInt(50000));
    });

    it("оплата картой: наличных нет, сдача = 0", () => {
      const cardReceipt: ReceiptView = {
        ...sampleReceipt,
        payments: [{ method: "CARD", amount: "34100.00" }],
      };
      const { cashPayment, cashAmount, receivedCash } = getReceiptPrintDetails(cardReceipt, BigInt(0));
      expect(cashPayment).toBeUndefined();
      expect(cashAmount).toBe(BigInt(0));
      expect(receivedCash).toBe(BigInt(0));
    });

    it("смешанная оплата (карта + наличные): расчёт принятой наличности", () => {
      const mixedReceipt: ReceiptView = {
        ...sampleReceipt,
        payments: [
          { method: "CARD", amount: "14100.00" },
          { method: "CASH", amount: "20000.00" },
        ],
      };
      // Наличная часть 20 000, дали 30 000, сдача 10 000
      const change = BigInt(10000);
      const { cashPayment, cashAmount, receivedCash } = getReceiptPrintDetails(mixedReceipt, change);
      expect(cashPayment).toBeDefined();
      expect(cashAmount).toBe(BigInt(20000));
      expect(receivedCash).toBe(BigInt(30000));
    });
  });

  describe("локализация печати чека", () => {
    it("ключи печати переведены на ru и uz-Latn", () => {
      expect(translate("ru", "pos.receipt.print")).toBe("Печать чека");
      expect(translate("uz-Latn", "pos.receipt.print")).toBe("Chekni chop etish");

      expect(translate("ru", "pos.receipt.printWidth58")).toBe("58 мм");
      expect(translate("uz-Latn", "pos.receipt.printWidth58")).toBe("58 mm");

      expect(translate("ru", "pos.receipt.printWidth80")).toBe("80 мм");
      expect(translate("uz-Latn", "pos.receipt.printWidth80")).toBe("80 mm");

      expect(translate("ru", "pos.receipt.thanks")).toBe("Спасибо за покупку!");
      expect(translate("uz-Latn", "pos.receipt.thanks")).toBe("Xaridingiz uchun rahmat!");

      expect(translate("ru", "pos.receipt.notFiscal")).toBe("НЕ ФИСКАЛЬНЫЙ ЧЕК");
      expect(translate("uz-Latn", "pos.receipt.notFiscal")).toBe("FISKAL BOʻLMAGAN CHEK");
    });

    it("формат суммы в чеке соответствует принятым стандартам (без лишних копеек при целых суммах)", () => {
      expect(formatMoney(sampleReceipt.total, "сум")).toBe("34\u00a0100\u00a0сум");
      expect(formatMoney(sampleReceipt.items[0].unitPrice, "сум")).toBe("4\u00a0000\u00a0сум");
    });
  });
});
