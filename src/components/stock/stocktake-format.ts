// Форматы ревизии без React: количество из API ("20.000" → "20", "1.500" → "1,5", "-2.000" → "−2").
export function qtyText(qty: string): string {
  const neg = qty.startsWith("-");
  const abs = neg ? qty.slice(1) : qty;
  const text = abs.includes(".") ? abs.replace(/\.?0+$/, "").replace(".", ",") : abs;
  return neg ? `−${text}` : text;
}

// Разница со знаком: "+1", "−2", "0".
export function diffText(diff: string): string {
  const text = qtyText(diff);
  return text === "0" || text.startsWith("−") ? text : `+${text}`;
}

// Ввод количества: запятая допустима, в API уходит точка.
export const normalizeQty = (v: string) => v.trim().replace(",", ".");
