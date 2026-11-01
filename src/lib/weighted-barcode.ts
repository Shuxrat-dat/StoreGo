import { z } from "zod";

// Весовой штрихкод этикетки с весов (T23, E3): префикс, номер товара на весах (PLU), значение (вес или сумма), контрольная цифра.
// Формат у каждой модели весов свой, поэтому профиль не зашит в код: он подбирается по образцам этикеток магазина (learnProfile)
// и проверяется на этих же образцах. Числа считаются целыми (BigInt) и строками, без float.

export const DIVISORS = [1, 10, 100, 1000, 10000] as const;

export const weightedProfileSchema = z
  .object({
    prefix: z.string().regex(/^\d{1,3}$/),
    length: z.number().int().min(8).max(14),
    pluStart: z.number().int().min(0),
    pluLength: z.number().int().min(1).max(8),
    valueStart: z.number().int().min(0),
    valueLength: z.number().int().min(2).max(8),
    valueKind: z.enum(["weight", "price"]),
    divisor: z.union([z.literal(1), z.literal(10), z.literal(100), z.literal(1000), z.literal(10000)]),
    checkDigit: z.boolean(),
  })
  .superRefine((p, ctx) => {
    const payloadEnd = p.length - (p.checkDigit ? 1 : 0);
    const plu = [p.pluStart, p.pluStart + p.pluLength] as const;
    const val = [p.valueStart, p.valueStart + p.valueLength] as const;
    const fail = (message: string) => ctx.addIssue({ code: "custom", message });
    if (plu[0] < p.prefix.length || val[0] < p.prefix.length) fail("overlap_prefix");
    if (plu[1] > payloadEnd || val[1] > payloadEnd) fail("out_of_range");
    if (plu[0] < val[1] && val[0] < plu[1]) fail("overlap_fields");
  });

export type WeightedProfile = z.infer<typeof weightedProfileSchema>;
export type WeightedParse = { plu: string; value: string; kind: "weight" | "price" };

const decimalsOf = (divisor: number) => String(divisor).length - 1;

// Целое число в виде десятичной строки с заданным числом знаков: (1250, 3) -> "1.250".
function scaled(int: bigint, decimals: number): string {
  const digits = int.toString().padStart(decimals + 1, "0");
  return decimals === 0 ? digits : `${digits.slice(0, -decimals)}.${digits.slice(-decimals)}`;
}

// Контрольная цифра GS1 (EAN-13, EAN-8 и т.п.): веса 3 и 1 справа налево, не считая самой цифры.
export function hasValidCheckDigit(code: string): boolean {
  if (!/^\d{8,14}$/.test(code)) return false;
  let sum = 0;
  for (let i = code.length - 2, w = 3; i >= 0; i--, w = w === 3 ? 1 : 3) sum += Number(code[i]) * w;
  return (10 - (sum % 10)) % 10 === Number(code[code.length - 1]);
}

// Разбор кода по профилю. null — это не весовая этикетка этого профиля (другая длина, префикс, контрольная цифра).
// Вес — строка с 3 знаками после запятой (кг), сумма — строка с 2 знаками.
export function parseWeighted(code: string, profile: WeightedProfile): WeightedParse | null {
  if (code.length !== profile.length || !/^\d+$/.test(code) || !code.startsWith(profile.prefix)) return null;
  if (profile.checkDigit && !hasValidCheckDigit(code)) return null;
  const plu = code.slice(profile.pluStart, profile.pluStart + profile.pluLength);
  const raw = BigInt(code.slice(profile.valueStart, profile.valueStart + profile.valueLength));
  const target = profile.valueKind === "weight" ? 3 : 2;
  // Приводим к 3 знакам (вес) или 2 (сумма): лишние знаки отбрасываем только если они нулевые, иначе код не по профилю.
  let int = raw;
  let have = decimalsOf(profile.divisor);
  while (have < target) {
    int *= BigInt(10);
    have += 1;
  }
  while (have > target) {
    if (int % BigInt(10) !== BigInt(0)) return null;
    int /= BigInt(10);
    have -= 1;
  }
  return { plu, value: scaled(int, target), kind: profile.valueKind };
}

export type LearnSample = { code: string; value: string };
export type LearnFailure = "too_few" | "bad_code" | "bad_value" | "length_differs" | "not_found";
export type LearnResult = { ok: true; candidates: WeightedProfile[] } | { ok: false; reason: LearnFailure };

// Значение с этикетки ("1,250" или "12500.5") -> целое в масштабе decimals; null, если знаков больше, чем помещается без потерь.
export function toScaledInt(value: string, decimals: number): bigint | null {
  const m = /^(\d+)(?:[.,](\d+))?$/.exec(value.trim());
  if (!m) return null;
  const trimmed = (m[2] ?? "").replace(/0+$/, "");
  if (trimmed.length > decimals) return null;
  return BigInt(m[1] + trimmed.padEnd(decimals, "0"));
}

// Подбор профиля по образцам: код с этикетки и значение (вес в кг или сумма), напечатанное на ней. Нужно не меньше двух образцов
// с разными значениями. Возвращает до трёх подходящих профилей, лучший первым; сохранять профиль нужно только после проверки на образцах.
export function learnProfile(samples: LearnSample[], kind: "weight" | "price"): LearnResult {
  if (samples.length < 2) return { ok: false, reason: "too_few" };
  const codes = samples.map((s) => s.code.trim());
  if (codes.some((c) => !/^\d{8,14}$/.test(c))) return { ok: false, reason: "bad_code" };
  const length = codes[0].length;
  if (codes.some((c) => c.length !== length)) return { ok: false, reason: "length_differs" };
  if (samples.some((s) => toScaledInt(s.value, 4) === null)) return { ok: false, reason: "bad_value" };
  if (new Set(samples.map((s) => toScaledInt(s.value, 4))).size < 2) return { ok: false, reason: "too_few" };

  // Префикс — только первая цифра, общая для всех образцов. Вторую цифру нельзя угадывать: у образцов она может совпасть случайно
  // (одинаковые первые цифры номера товара), и тогда этикетки других товаров перестали бы распознаваться.
  const prefixLen = 1;
  if (!codes.every((c) => c[0] === codes[0][0])) return { ok: false, reason: "not_found" };
  const prefix = codes[0].slice(0, prefixLen);
  const checkDigit = codes.every(hasValidCheckDigit);
  const payloadEnd = length - (checkDigit ? 1 : 0);

  const found: { profile: WeightedProfile; score: number }[] = [];
  for (const divisor of DIVISORS) {
    const wanted = samples.map((s) => toScaledInt(s.value, decimalsOf(divisor)));
    if (wanted.some((w) => w === null)) continue;
    for (let valueLength = 3; valueLength <= 8; valueLength++) {
      for (let valueStart = prefixLen; valueStart + valueLength <= payloadEnd; valueStart++) {
        if (!codes.every((c, i) => BigInt(c.slice(valueStart, valueStart + valueLength)) === wanted[i])) continue;
        // Номер товара — оставшиеся цифры между префиксом и значением, а если значение сразу после префикса — после значения.
        const before = valueStart - prefixLen;
        const after = payloadEnd - (valueStart + valueLength);
        const [pluStart, pluLength] = before > 0 ? [prefixLen, before] : [valueStart + valueLength, after];
        if (pluLength < 1 || pluLength > 8) continue;
        const profile: WeightedProfile = { prefix, length, pluStart, pluLength, valueStart, valueLength, valueKind: kind, divisor, checkDigit };
        if (!weightedProfileSchema.safeParse(profile).success) continue;
        // Предпочтения: значение в конце кода, длина 5, вес в граммах (1000) или сумма в сумах (1).
        const preferred = kind === "weight" ? 1000 : 1;
        const score = (valueStart + valueLength === payloadEnd ? 100 : 0) + (valueLength === 5 ? 20 : -Math.abs(valueLength - 5)) + (divisor === preferred ? 10 : 0);
        found.push({ profile, score });
      }
    }
  }
  if (found.length === 0) return { ok: false, reason: "not_found" };
  found.sort((a, b) => b.score - a.score);
  return { ok: true, candidates: found.slice(0, 3).map((f) => f.profile) };
}
