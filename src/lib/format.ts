// Сумма для показа: целые без копеек, с копейками только если они не нулевые.
export function formatMoney(value: string, suffix: string): string {
  const [integer, fraction = "00"] = value.split(".");
  const grouped = integer.replace(/\B(?=(\d{3})+(?!\d))/g, "\u00a0");
  const decimals = /^0*$/.test(fraction) ? "" : `,${fraction.padEnd(2, "0")}`;
  return `${grouped}${decimals}\u00a0${suffix}`;
}
