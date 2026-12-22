// Расчёт возврата на клиенте. Без float: количество в тысячных, деньги в тиынах (BigInt).
// Итог всегда пересчитывает и проверяет сервер; здесь — предпросмотр суммы и проверка полей до отправки.

export type RefundItemState = {
  saleItemId: string;
  productId: string;
  name: string;
  unitCode: string;
  // Упаковка (F1b): возвращается только целыми упаковками.
  packageName?: string | null;
  unitQty?: string;
  qty: string;
  refundedQty: string;
  remainingQty: string;
  unitPrice: string;
  lineTotal: string;
  refundedAmount: string;
  remainingAmount: string;
};

export type PayMethod = "CASH" | "CARD";
// Способы, которыми был оплачен чек: к деньгам добавлены монеты клиента (K2a).
// DEBT — часть чека в долг (насия, H1): при возврате сначала уменьшает долг клиента.
export type PaidMethod = PayMethod | "COINS" | "DEBT";

// "1,5" / "1.500" -> BigInt(1500); не больше трёх знаков после запятой.
export function parseQtyMilli(input: string): bigint | null {
  const v = input.trim().replace(",", ".");
  const m = /^(\d{1,9})(?:\.(\d{1,3}))?$/.exec(v);
  if (!m) return null;
  return BigInt(m[1]) * BigInt(1000) + BigInt((m[2] ?? "").padEnd(3, "0"));
}

// "5000" / "5000.50" -> BigInt(500050); не больше двух знаков после запятой.
export function parseCents(input: string): bigint | null {
  const v = input.trim().replace(",", ".");
  const m = /^(\d{1,12})(?:\.(\d{1,2}))?$/.exec(v);
  if (!m) return null;
  return BigInt(m[1]) * BigInt(100) + BigInt((m[2] ?? "").padEnd(2, "0"));
}

export function formatCents(cents: bigint): string {
  const abs = cents < BigInt(0) ? -cents : cents;
  return `${cents < BigInt(0) ? "-" : ""}${abs / BigInt(100)}.${String(abs % BigInt(100)).padStart(2, "0")}`;
}

export function formatMilli(milli: bigint): string {
  return `${milli / BigInt(1000)}.${String(milli % BigInt(1000)).padStart(3, "0")}`;
}

// Как на сервере (lineTotal): qty × цена, округление half-up до целого сума. Возврат остатка позиции берёт остаток суммы.
export function lineRefundCents(qtyMilli: bigint, item: RefundItemState): bigint {
  const remainingQty = parseQtyMilli(item.remainingQty) ?? BigInt(0);
  const remainingAmount = parseCents(item.remainingAmount) ?? BigInt(0);
  if (qtyMilli === remainingQty) return remainingAmount;
  const price = parseCents(item.unitPrice) ?? BigInt(0);
  const whole = (qtyMilli * price + BigInt(50000)) / BigInt(100000);
  const cents = whole * BigInt(100);
  return cents < remainingAmount ? cents : remainingAmount;
}

export type QtyCheck = { ok: true; milli: bigint } | { ok: false };

// Пустое поле — позиция не возвращается. Штучный товар — только целое; больше остатка нельзя.
export function checkQty(input: string, item: RefundItemState): QtyCheck | "empty" {
  if (input.trim() === "") return "empty";
  const milli = parseQtyMilli(input);
  if (milli === null || milli <= BigInt(0)) return { ok: false };
  if ((item.unitCode === "pcs" || item.packageName) && milli % BigInt(1000) !== BigInt(0)) return { ok: false };
  if (milli > (parseQtyMilli(item.remainingQty) ?? BigInt(0))) return { ok: false };
  return { ok: true, milli };
}

// Выплата по умолчанию: сначала наличными в пределах оплаченного наличными, остаток на карту.
export function defaultPayout(totalCents: bigint, caps: Record<PayMethod, bigint>): Record<PayMethod, bigint> {
  const cash = totalCents < caps.CASH ? totalCents : caps.CASH;
  return { CASH: cash, CARD: totalCents - cash };
}

// Сколько по каждому способу ещё можно вернуть: оплачено − уже возвращено.
export function payoutCaps(
  paid: { method: PaidMethod; amount: string }[],
  refunded: { method: PaidMethod; amount: string }[],
): Record<PayMethod, bigint> {
  const sum = (rows: { method: PaidMethod; amount: string }[], m: PayMethod) =>
    rows.filter((r) => r.method === m).reduce((acc, r) => acc + (parseCents(r.amount) ?? BigInt(0)), BigInt(0));
  return { CASH: sum(paid, "CASH") - sum(refunded, "CASH"), CARD: sum(paid, "CARD") - sum(refunded, "CARD") };
}

// Чек в долг (насия, H1), как на сервере: возврат сначала уменьшает долг клиента — не больше суммы возврата, долговой части
// чека, ещё не возвращённой в долг, и текущего долга клиента. Остаток долговой части (клиент её уже погасил) выплачивается
// наличными: cashExtra добавляется к пределу наличных.
export function debtRefund(a: {
  refundCents: bigint;
  paid: { method: PaidMethod; amount: string }[];
  refunded: { method: PaidMethod; amount: string }[];
  customerDebt: string | null;
}): { debtBack: bigint; cashExtra: bigint } {
  const sum = (rows: { method: PaidMethod; amount: string }[]) =>
    rows.filter((r) => r.method === "DEBT").reduce((acc, r) => acc + (parseCents(r.amount) ?? BigInt(0)), BigInt(0));
  const left = sum(a.paid) - sum(a.refunded);
  if (left <= BigInt(0)) return { debtBack: BigInt(0), cashExtra: BigInt(0) };
  const balance = a.customerDebt === null ? BigInt(0) : (parseCents(a.customerDebt) ?? BigInt(0));
  let debtBack = a.refundCents < left ? a.refundCents : left;
  if (balance < debtBack) debtBack = balance;
  if (debtBack < BigInt(0)) debtBack = BigInt(0);
  return { debtBack, cashExtra: left - debtBack };
}

export type PayoutCheck = "ok" | "sum" | "cap";

export function checkPayout(totalCents: bigint, payout: Record<PayMethod, bigint>, caps: Record<PayMethod, bigint>): PayoutCheck {
  if (payout.CASH < BigInt(0) || payout.CARD < BigInt(0) || payout.CASH + payout.CARD !== totalCents) return "sum";
  if (payout.CASH > caps.CASH || payout.CARD > caps.CARD) return "cap";
  return "ok";
}

// Дата и время по Узбекистану (UTC+5): одинаково на сервере и в браузере.
const dateTimeFormatter = new Intl.DateTimeFormat("ru-RU", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "Asia/Tashkent",
});
export const formatTashkent = (iso: string): string => dateTimeFormatter.format(new Date(iso));
