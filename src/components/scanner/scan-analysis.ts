import { SCAN_GAP_MS, SCAN_MIN_LENGTH } from "@/components/kassa/scan-capture";

// Анализ скана для мастера проверки сканера (E2, D71). Чистая логика без React и DOM: по нажатиям, которые «напечатал»
// сканер, определяет, примет ли такой скан касса (те же пороги, что в scan-capture.ts), и что поменять в сканере, если нет.
// Сканер работает как клавиатура: код очень быстро и завершение Enter или Tab. Что не проверено на реальном сканере, не утверждаем.

export type ScanTerminator = "Enter" | "Tab" | "none";
export type TypedChar = { ch: string; at: number };
export type ScanReading = {
  code: string;
  length: number;
  terminator: ScanTerminator;
  // Среднее и наибольшее время между соседними символами, мс (для кода из одного символа — 0).
  avgGapMs: number;
  maxGapMs: number;
};

export function buildReading(chars: TypedChar[], terminator: ScanTerminator): ScanReading {
  const gaps = chars.slice(1).map((c, i) => c.at - chars[i].at);
  const total = gaps.reduce((s, g) => s + g, 0);
  return {
    code: chars.map((c) => c.ch).join(""),
    length: chars.length,
    terminator,
    avgGapMs: gaps.length > 0 ? Math.round((total / gaps.length) * 10) / 10 : 0,
    maxGapMs: gaps.length > 0 ? Math.max(...gaps) : 0,
  };
}

// Контрольная цифра EAN/UPC (8, 12, 13 цифр): веса 3 и 1 справа налево, без последней цифры.
export function hasValidCheckDigit(digits: string): boolean {
  if (!/^\d+$/.test(digits) || ![8, 12, 13].includes(digits.length)) return false;
  const body = digits.slice(0, -1);
  let sum = 0;
  for (let i = 0; i < body.length; i++) sum += Number(body[body.length - 1 - i]) * (i % 2 === 0 ? 3 : 1);
  return (10 - (sum % 10)) % 10 === Number(digits[digits.length - 1]);
}

export type FindingId =
  | "terminatorOk"
  | "noTerminator"
  | "fast"
  | "slow"
  | "tooShort"
  | "layout"
  | "formatEan"
  | "formatEanBad"
  | "formatOther"
  | "weightLabel";
export type Finding = { id: FindingId; level: "ok" | "warn" | "error"; vars?: Record<string, string | number> };

export type Verdict = "ok" | "warn" | "error";

// Нерусские и прочие не-ASCII символы в коде: сканер или раскладка Windows «печатает» не латиницу и цифры.
const NON_ASCII = /[^ -~]/;

export function diagnose(r: ScanReading): { findings: Finding[]; verdict: Verdict } {
  const findings: Finding[] = [];

  if (r.terminator === "none") findings.push({ id: "noTerminator", level: "error" });
  else findings.push({ id: "terminatorOk", level: "ok", vars: { key: r.terminator } });

  if (r.length < SCAN_MIN_LENGTH) findings.push({ id: "tooShort", level: "error", vars: { min: SCAN_MIN_LENGTH } });

  if (r.length > 1) {
    // Касса рвёт серию, если пауза между символами больше SCAN_GAP_MS: такой скан она не примет.
    if (r.maxGapMs > SCAN_GAP_MS) findings.push({ id: "slow", level: "error", vars: { max: Math.round(r.maxGapMs), limit: SCAN_GAP_MS } });
    else findings.push({ id: "fast", level: "ok", vars: { avg: r.avgGapMs, max: Math.round(r.maxGapMs) } });
  }

  if (NON_ASCII.test(r.code)) findings.push({ id: "layout", level: "error" });

  if (/^\d+$/.test(r.code)) {
    if ([8, 12, 13].includes(r.length)) {
      findings.push(hasValidCheckDigit(r.code) ? { id: "formatEan", level: "ok", vars: { length: r.length } } : { id: "formatEanBad", level: "warn", vars: { length: r.length } });
      // EAN-13 с префиксом 2 — типичный формат весовой этикетки; разбор настраивается отдельно (весы, E3).
      if (r.length === 13 && r.code.startsWith("2")) findings.push({ id: "weightLabel", level: "ok" });
    } else {
      findings.push({ id: "formatOther", level: "ok", vars: { length: r.length } });
    }
  } else if (!NON_ASCII.test(r.code)) {
    findings.push({ id: "formatOther", level: "ok", vars: { length: r.length } });
  }

  const verdict: Verdict = findings.some((f) => f.level === "error") ? "error" : findings.some((f) => f.level === "warn") ? "warn" : "ok";
  return { findings, verdict };
}

// Итог по нескольким сканам: «ок» только если все последние сканы без ошибок (одного удачного мало: проверяем стабильность).
export function summarize(readings: ScanReading[], need = 3): { verdict: Verdict | "pending"; count: number } {
  const last = readings.slice(0, need);
  if (last.length < need) return { verdict: "pending", count: readings.length };
  const verdicts = last.map((r) => diagnose(r).verdict);
  if (verdicts.includes("error")) return { verdict: "error", count: readings.length };
  if (verdicts.includes("warn")) return { verdict: "warn", count: readings.length };
  return { verdict: "ok", count: readings.length };
}
