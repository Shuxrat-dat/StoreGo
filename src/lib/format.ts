export const NBSP = "\u00a0";

// Разряды через пробел: 1250000 → "1 250 000". По умолчанию неразрывный пробел, чтобы сумма не переносилась посередине числа.
export function groupThousands(digits: string, separator: string = NBSP): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, separator);
}

// Сумма для показа: целые без копеек, с копейками только если они не нулевые.
export function formatMoney(value: string, suffix: string): string {
  const [integer, fraction = "00"] = value.split(".");
  const grouped = groupThousands(integer);
  const decimals = /^0*$/.test(fraction) ? "" : `,${fraction.padEnd(2, "0")}`;
  return `${grouped}${decimals}\u00a0${suffix}`;
}
