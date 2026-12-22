import {
  buildProductPayload,
  buildPurchasePayload,
  buildReceivePayload,
  describeScan,
  emptyForm,
  mergeDirectory,
  num,
  type DirectoryHit,
  validateQuick,
  validateReceive,
  type QuickForm,
} from "@/components/catalog/quick-add-flow";

const base = (over: Partial<QuickForm> = {}): QuickForm => ({ ...emptyForm("unit-1"), name: "Молоко", salePrice: "18000", ...over });

describe("числа из полей", () => {
  it("убирает пробелы и меняет запятую на точку", () => {
    expect(num("18 000")).toBe("18000");
    expect(num("1,5")).toBe("1.5");
    expect(num(" 12 500,50 ")).toBe("12500.50");
  });
});

describe("проверка нового товара", () => {
  it("минимальный товар: название и цена продажи", () => {
    expect(validateQuick(base(), { allowsFraction: false })).toEqual({});
  });

  it("название, цена, мин. остаток и штрихкод", () => {
    expect(validateQuick(base({ name: "  " }), { allowsFraction: false }).name).toBeDefined();
    expect(validateQuick(base({ salePrice: "" }), { allowsFraction: false }).price).toBeDefined();
    expect(validateQuick(base({ salePrice: "12,345" }), { allowsFraction: false }).price).toBeDefined();
    expect(validateQuick(base({ minStock: "-1" }), { allowsFraction: false }).minStock).toBeDefined();
    expect(validateQuick(base({ barcode: "12" }), { allowsFraction: false }).barcode).toBeDefined();
    expect(validateQuick(base({ barcode: "4780001000011" }), { allowsFraction: false })).toEqual({});
  });

  it("количество требует закупочную цену; для штучных только целое", () => {
    expect(validateQuick(base({ qty: "10" }), { allowsFraction: false }).cost).toBeDefined();
    expect(validateQuick(base({ qty: "10", costPrice: "0" }), { allowsFraction: false }).cost).toBeDefined();
    expect(validateQuick(base({ qty: "10", costPrice: "14 000" }), { allowsFraction: false })).toEqual({});
    expect(validateQuick(base({ qty: "1,5", costPrice: "14000" }), { allowsFraction: false }).qty).toBeDefined();
    expect(validateQuick(base({ qty: "1,5", costPrice: "14000" }), { allowsFraction: true })).toEqual({});
    expect(validateQuick(base({ qty: "0", costPrice: "14000" }), { allowsFraction: true }).qty).toBeDefined();
  });

  it("весовой товар только с дробной единицей", () => {
    expect(validateQuick(base({ isWeighed: true }), { allowsFraction: false }).unit).toBeDefined();
    expect(validateQuick(base({ isWeighed: true }), { allowsFraction: true })).toEqual({});
  });
});

describe("сборка запросов", () => {
  it("товар: цены с точкой, штрихкод списком, категория null", () => {
    expect(buildProductPayload(base({ salePrice: "18 000", barcode: " 4780001000011 ", minStock: "5" }))).toEqual({
      name: "Молоко",
      categoryId: null,
      unitId: "unit-1",
      isWeighed: false,
      salePrice: "18000",
      minStock: "5",
      barcodes: ["4780001000011"],
    });
    expect(buildProductPayload(base()).barcodes).toEqual([]);
  });

  it("приход создаётся только при указанном количестве", () => {
    expect(buildPurchasePayload("p1", base())).toBeNull();
    expect(buildPurchasePayload("p1", base({ qty: "10", costPrice: "14 000" }))).toEqual({ items: [{ productId: "p1", qty: "10", unitCost: "14000" }] });
  });

  it("приход по найденному товару: проверка и запрос", () => {
    expect(validateReceive({ qty: "5", cost: "14000" }, { allowsFraction: false })).toEqual({});
    expect(validateReceive({ qty: "", cost: "14000" }, { allowsFraction: false }).qty).toBeDefined();
    expect(validateReceive({ qty: "5", cost: "" }, { allowsFraction: false }).cost).toBeDefined();
    expect(validateReceive({ qty: "2,5", cost: "14000" }, { allowsFraction: false }).qty).toBeDefined();
    expect(buildReceivePayload("p1", { qty: "2,5", cost: "9 500" })).toEqual({ items: [{ productId: "p1", qty: "2.5", unitCost: "9500" }] });
  });
});

describe("что прислал сканер", () => {
  it("длина кода и признак «только цифры»", () => {
    expect(describeScan(" 4780001000011 ")).toEqual({ code: "4780001000011", length: 13, digitsOnly: true });
    expect(describeScan("ДЩЩЛ-123")).toMatchObject({ digitsOnly: false });
    expect(describeScan("AB-1234").digitsOnly).toBe(false);
  });
});

describe("подстановка из общего справочника", () => {
  const hit: DirectoryHit = {
    found: true,
    item: { id: "c1", name: "Молоко 1 л", categoryName: "Молочка", unitCode: "l", hasImage: true },
    unitId: "unit-l",
    categoryId: "cat-1",
  };

  it("в пустую форму подставляет название, категорию и единицу; цены и остаток не трогает", () => {
    const f = mergeDirectory({ ...emptyForm("unit-pcs"), barcode: "4006381333931" }, hit, "unit-pcs");
    expect(f).toMatchObject({ name: "Молоко 1 л", categoryId: "cat-1", unitId: "unit-l", barcode: "4006381333931", salePrice: "", costPrice: "", qty: "", minStock: "0" });
  });

  it("не затирает введённое: название, выбранную категорию и единицу не по умолчанию", () => {
    const f = mergeDirectory({ ...emptyForm("unit-kg"), name: "Мой кефир", categoryId: "cat-9" }, hit, "unit-pcs");
    expect(f).toMatchObject({ name: "Мой кефир", categoryId: "cat-9", unitId: "unit-kg" });
  });

  it("единица или категория не найдены в магазине — остаются по умолчанию; нет записи — форма без изменений", () => {
    const partial: DirectoryHit = { ...hit, unitId: null, categoryId: null };
    expect(mergeDirectory(emptyForm("unit-pcs"), partial, "unit-pcs")).toMatchObject({ name: "Молоко 1 л", categoryId: "", unitId: "unit-pcs" });
    const base = emptyForm("unit-pcs");
    expect(mergeDirectory(base, { found: false, unitId: null, categoryId: null }, "unit-pcs")).toBe(base);
  });
});
