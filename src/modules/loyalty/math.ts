// Расчёты монет (K2a, D69). Чистые функции без доступа к БД: их же использует интерфейс (кассы и возврата).
// Суммы чеков — целые сумы, монета = 1 сум. Всё считается целыми числами (BigInt), чтобы не терять точность на больших суммах.

const BP = BigInt(10000);

// Процент задаётся с двумя знаками (например 2.5), считаем в сотых долях процента.
const basisPoints = (percent: number | string): bigint => BigInt(Math.round(Number(percent) * 100));

// floor(amount × percent / 100).
export function floorPercent(amount: number, percent: number | string): number {
  if (amount <= 0) return 0;
  return Number((BigInt(amount) * basisPoints(percent)) / BP);
}

// Сколько монет клиент начисляется: процент от суммы, оплаченной деньгами (не монетами), вниз до целого.
export const accrualFor = (moneyPaid: number, accrualPercent: number | string): number => floorPercent(moneyPaid, accrualPercent);

// Максимум монет, которыми можно оплатить чек.
export const maxRedeemCoins = (saleTotal: number, maxRedeemPercent: number | string): number => floorPercent(saleTotal, maxRedeemPercent);

// floor(part × share / whole): доля part, соответствующая доле share от whole.
export function proportional(part: number, share: number, whole: number): number {
  if (part <= 0 || share <= 0 || whole <= 0) return 0;
  return Number((BigInt(part) * BigInt(share)) / BigInt(whole));
}

type RefundShare = {
  saleTotal: number; // сумма чека
  alreadyRefundedTotal: number; // уже возвращено по чеку до этого возврата
  refundTotal: number; // сумма этого возврата
};

// Возврат завершает чек целиком: после него возвращено всё. Тогда доля берётся остатком, без потери из-за округления.
const exhausts = (r: RefundShare) => r.alreadyRefundedTotal + r.refundTotal >= r.saleTotal;

// Сколько потраченных монет вернуть клиенту при этом возврате: доля монет в чеке, пропорциональная доле возврата.
export function coinsBackFor(r: RefundShare & { coinsPaid: number; alreadyCoinsBack: number }): number {
  const left = Math.max(0, r.coinsPaid - r.alreadyCoinsBack);
  if (r.coinsPaid <= 0 || left === 0) return 0;
  return exhausts(r) ? left : Math.min(left, proportional(r.coinsPaid, r.refundTotal, r.saleTotal));
}

// Сколько начисленных за чек монет снять при этом возврате (до проверки баланса): доля начисления, пропорциональная возврату.
export function accrualReversalFor(r: RefundShare & { accrued: number; alreadyReversed: number }): number {
  const left = Math.max(0, r.accrued - r.alreadyReversed);
  if (r.accrued <= 0 || left === 0) return 0;
  return exhausts(r) ? left : Math.min(left, proportional(r.accrued, r.refundTotal, r.saleTotal));
}

// Начисление с учётом ускорителей (K2b). Множитель строки — в десятых долях (×2 = 20, ×1,5 = 15, без ускорителя = 10).
// Часть чека, оплаченная монетами, уменьшает начисление пропорционально по всем строкам:
// floor(moneyPaid × Σ(сумма строки × множитель) × процент / (сумма чека × 100)). Без ускорителей совпадает с accrualFor.
export function accrualForLines(a: {
  lines: { lineTotal: number; multiplierTenths: number }[];
  moneyPaid: number;
  accrualPercent: number | string;
}): number {
  const total = a.lines.reduce((s, l) => s + l.lineTotal, 0);
  if (a.moneyPaid <= 0 || total <= 0) return 0;
  const weighted = a.lines.reduce((s, l) => s + BigInt(l.lineTotal) * BigInt(l.multiplierTenths), BigInt(0));
  return Number((BigInt(a.moneyPaid) * weighted * basisPoints(a.accrualPercent)) / (BigInt(total) * BigInt(10) * BP));
}
