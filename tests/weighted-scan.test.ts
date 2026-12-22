import { resolveWeightedScan } from "@/components/kassa/weighted-scan";
import type { WeightedProfile } from "@/lib/weighted-barcode";
import type { PosProduct } from "@/modules/inventory/service";

// Синтетические этикетки: "2" + PLU(6) + значение(5) + контрольная цифра (настоящих образцов весов пока нет, Q30).
function label(plu: string, value: string): string {
  const body = `2${plu}${value}`;
  let sum = 0;
  for (let i = body.length - 1, w = 3; i >= 0; i--, w = w === 3 ? 1 : 3) sum += Number(body[i]) * w;
  return body + ((10 - (sum % 10)) % 10);
}

const weight: WeightedProfile = { prefix: "2", length: 13, pluStart: 1, pluLength: 6, valueStart: 7, valueLength: 5, valueKind: "weight", divisor: 1000, checkDigit: true };
const price: WeightedProfile = { ...weight, valueKind: "price", divisor: 1 };

const apples = { id: "p1", name: "Яблоки", plu: "123", salePrice: "12000.00" } as PosProduct;
const cheese = { id: "p2", name: "Сыр", plu: "4567", salePrice: "80000.00" } as PosProduct;
const plain = { id: "p3", name: "Хлеб", plu: null, salePrice: "3000.00" } as PosProduct;
const products = [apples, cheese, plain];

describe("resolveWeightedScan", () => {
  it("вес с этикетки: PLU с ведущими нулями находит товар, количество в граммах", () => {
    expect(resolveWeightedScan(label("000123", "01250"), weight, products)).toEqual({ kind: "ok", product: apples, qtyMilli: 1250 });
    expect(resolveWeightedScan(label("004567", "00005"), weight, products)).toEqual({ kind: "ok", product: cheese, qtyMilli: 5 });
  });

  it("сумма на этикетке: вес = сумма / цена, округление до грамма (half-up)", () => {
    // 15 000 / 12 000 = 1,25 кг
    expect(resolveWeightedScan(label("000123", "15000"), price, products)).toEqual({ kind: "ok", product: apples, qtyMilli: 1250 });
    // 10 000 / 12 000 = 0,8333… -> 833 г
    expect(resolveWeightedScan(label("000123", "10000"), price, products)).toMatchObject({ kind: "ok", qtyMilli: 833 });
    // 11 000 / 12 000 = 0,91666… -> 917 г
    expect(resolveWeightedScan(label("000123", "11000"), price, products)).toMatchObject({ kind: "ok", qtyMilli: 917 });
  });

  it("не весовая этикетка -> none: нет профиля, другая длина, префикс или контрольная цифра", () => {
    const ok = label("000123", "01250");
    expect(resolveWeightedScan(ok, null, products)).toEqual({ kind: "none" });
    expect(resolveWeightedScan("4780000000017", weight, products)).toEqual({ kind: "none" });
    expect(resolveWeightedScan("123", weight, products)).toEqual({ kind: "none" });
    expect(resolveWeightedScan(ok.slice(0, 12) + ((Number(ok[12]) + 1) % 10), weight, products)).toEqual({ kind: "none" });
  });

  it("этикетка распознана, но товара с таким PLU нет (или у товара PLU не задан) -> unknown с кодом", () => {
    expect(resolveWeightedScan(label("000999", "01250"), weight, products)).toEqual({ kind: "unknown", plu: "999" });
    expect(resolveWeightedScan(label("000000", "01250"), weight, products)).toMatchObject({ kind: "unknown" });
  });

  it("нулевой вес и товар без цены при сумме на этикетке -> unknown, а не пустая строка чека", () => {
    expect(resolveWeightedScan(label("000123", "00000"), weight, products)).toMatchObject({ kind: "unknown" });
    const free = { ...apples, salePrice: "0.00" } as PosProduct;
    expect(resolveWeightedScan(label("000123", "15000"), price, [free])).toMatchObject({ kind: "unknown" });
  });
});
