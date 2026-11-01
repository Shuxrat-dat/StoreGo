import { hasValidCheckDigit, learnProfile, parseWeighted, weightedProfileSchema, type WeightedProfile } from "@/lib/weighted-barcode";

// Синтетические коды: настоящих этикеток с весов магазина пока нет (Q30). Формат: "2" + PLU(6) + значение(5) + контрольная цифра.
function withCheck(body: string): string {
  let sum = 0;
  for (let i = body.length - 1, w = 3; i >= 0; i--, w = w === 3 ? 1 : 3) sum += Number(body[i]) * w;
  return body + ((10 - (sum % 10)) % 10);
}
const label = (plu: string, value: string) => withCheck(`2${plu}${value}`);

const weightProfile: WeightedProfile = { prefix: "2", length: 13, pluStart: 1, pluLength: 6, valueStart: 7, valueLength: 5, valueKind: "weight", divisor: 1000, checkDigit: true };

describe("hasValidCheckDigit", () => {
  it("EAN-13: известные коды верны, испорченная цифра нет", () => {
    expect(hasValidCheckDigit("4006381333931")).toBe(true);
    expect(hasValidCheckDigit("4006381333932")).toBe(false);
    expect(hasValidCheckDigit("96385074")).toBe(true);
    expect(hasValidCheckDigit("abc")).toBe(false);
  });
});

describe("parseWeighted", () => {
  it("вес: 01250 при делителе 1000 -> 1.250 кг, PLU сохраняет ведущие нули", () => {
    expect(parseWeighted(label("000123", "01250"), weightProfile)).toEqual({ plu: "000123", value: "1.250", kind: "weight" });
    expect(parseWeighted(label("000123", "00005"), weightProfile)?.value).toBe("0.005");
    expect(parseWeighted(label("000123", "12345"), weightProfile)?.value).toBe("12.345");
  });

  it("сумма: 12500 при делителе 1 -> 12500.00", () => {
    const price: WeightedProfile = { ...weightProfile, valueKind: "price", divisor: 1 };
    expect(parseWeighted(label("000123", "12500"), price)).toEqual({ plu: "000123", value: "12500.00", kind: "price" });
  });

  it("делитель 100 для веса: 00125 -> 1.250", () => {
    const grams100: WeightedProfile = { ...weightProfile, divisor: 100 };
    expect(parseWeighted(label("000123", "00125"), grams100)?.value).toBe("1.250");
  });

  it("не по профилю -> null: другая длина, префикс, неверная контрольная цифра, не цифры", () => {
    const ok = label("000123", "01250");
    expect(parseWeighted(ok.slice(1), weightProfile)).toBeNull();
    expect(parseWeighted(`3${ok.slice(1)}`, weightProfile)).toBeNull();
    expect(parseWeighted(ok.slice(0, 12) + ((Number(ok[12]) + 1) % 10), weightProfile)).toBeNull();
    expect(parseWeighted("2abcdef012500", weightProfile)).toBeNull();
    expect(parseWeighted(ok.slice(0, 12) + ((Number(ok[12]) + 1) % 10), { ...weightProfile, checkDigit: false })).not.toBeNull();
  });
});

describe("weightedProfileSchema", () => {
  it("отвергает пересечение полей, выход за длину и вторжение в префикс", () => {
    expect(weightedProfileSchema.safeParse(weightProfile).success).toBe(true);
    expect(weightedProfileSchema.safeParse({ ...weightProfile, valueStart: 5 }).success).toBe(false);
    expect(weightedProfileSchema.safeParse({ ...weightProfile, valueStart: 9 }).success).toBe(false);
    expect(weightedProfileSchema.safeParse({ ...weightProfile, pluStart: 0 }).success).toBe(false);
    expect(weightedProfileSchema.safeParse({ ...weightProfile, divisor: 5 }).success).toBe(false);
  });
});

describe("learnProfile", () => {
  const samples = [
    { code: label("000123", "01250"), value: "1,250" },
    { code: label("000123", "00780"), value: "0.78" },
    { code: label("004567", "02300"), value: "2.3" },
  ];

  it("находит формат по трём образцам и он разбирает эти же образцы", () => {
    const result = learnProfile(samples, "weight");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.candidates[0]).toEqual(weightProfile);
    for (const s of samples) expect(parseWeighted(s.code, result.candidates[0])?.value).toBe(Number(s.value.replace(",", ".")).toFixed(3));
  });

  it("сумма на этикетке: подбирает делитель 1", () => {
    const priced = [
      { code: label("000123", "12500"), value: "12500" },
      { code: label("000123", "08000"), value: "8000" },
    ];
    const result = learnProfile(priced, "price");
    expect(result.ok && result.candidates[0]).toMatchObject({ valueStart: 7, valueLength: 5, divisor: 1, valueKind: "price" });
  });

  it("код без верной контрольной цифры: профиль с checkDigit false разбирает образцы", () => {
    const raw = [
      { code: "2000123001250", value: "1.25" },
      { code: "2000123000780", value: "0.78" },
    ];
    expect(raw.every((s) => hasValidCheckDigit(s.code))).toBe(false);
    const result = learnProfile(raw, "weight");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.candidates[0].checkDigit).toBe(false);
    for (const s of raw) expect(parseWeighted(s.code, result.candidates[0])?.value).toBe(Number(s.value).toFixed(3));
  });

  it("отказы с причиной: мало образцов, одинаковые значения, плохой код, разная длина, плохое значение, не найдено", () => {
    expect(learnProfile([samples[0]], "weight")).toEqual({ ok: false, reason: "too_few" });
    expect(learnProfile([samples[0], { ...samples[0] }], "weight")).toEqual({ ok: false, reason: "too_few" });
    expect(learnProfile([samples[0], { code: "12ab", value: "1" }], "weight")).toEqual({ ok: false, reason: "bad_code" });
    expect(learnProfile([samples[0], { code: samples[1].code.slice(1), value: "0.78" }], "weight")).toEqual({ ok: false, reason: "length_differs" });
    expect(learnProfile([samples[0], { code: samples[1].code, value: "abc" }], "weight")).toEqual({ ok: false, reason: "bad_value" });
    expect(learnProfile([samples[0], { code: samples[1].code, value: "9.999" }], "weight")).toEqual({ ok: false, reason: "not_found" });
  });
});
