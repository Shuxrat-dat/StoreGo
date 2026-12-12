import type { PrintWidth } from "./print-width";

// Печать чека через браузер: лист ровно по чеку. Без этого длину листа берёт драйвер принтера (у чековых он очень
// длинный), и принтер без остановки тянет пустую ленту (фото магазина, лента 58 мм, 04.12.2026).

// Ширина листа — печатная зона ленты (как ширина чека в globals.css): лента 58 мм -> 48 мм, 80 мм -> 72 мм.
const PAGE_WIDTH_MM: Record<PrintWidth, number> = { "58": 48, "80": 72 };
const PX_PER_MM = 96 / 25.4;
// Запас снизу, чтобы из-за округления конец чека не ушёл на второй лист.
const TAIL_MM = 4;

export function receiptPageCss(width: PrintWidth, heightPx: number): string {
  const widthMm = PAGE_WIDTH_MM[width];
  // Не меньше ширины: лист «шире, чем выше» браузер повернул бы в альбомный.
  const heightMm = Math.max(widthMm + 1, Math.ceil(heightPx / PX_PER_MM) + TAIL_MM);
  return `@page { size: ${widthMm}mm ${heightMm}mm; margin: 0; }`;
}

// Подписка на печать (кнопка, F10, Ctrl+P): перед печатью измеряется чек и задаётся лист, после — всё убирается,
// чтобы не повлиять на другие страницы печати (этикетки, возвраты). Возвращает функцию отписки.
export function installReceiptPrint(width: PrintWidth): () => void {
  let style: HTMLStyleElement | null = null;

  const after = () => {
    style?.remove();
    style = null;
    document.documentElement.classList.remove("printing-receipt");
  };
  const before = () => {
    after();
    const area = document.getElementById("receipt-print-area");
    if (!area) return;
    // На экране область скрыта: на время измерения показывается за пределами окна.
    area.style.setProperty("display", "block", "important");
    area.style.position = "absolute";
    area.style.left = "-10000px";
    const height = area.offsetHeight;
    area.style.removeProperty("display");
    area.style.removeProperty("position");
    area.style.removeProperty("left");
    style = document.createElement("style");
    style.textContent = receiptPageCss(width, height);
    document.head.appendChild(style);
    document.documentElement.classList.add("printing-receipt");
  };

  window.addEventListener("beforeprint", before);
  window.addEventListener("afterprint", after);
  return () => {
    window.removeEventListener("beforeprint", before);
    window.removeEventListener("afterprint", after);
    after();
  };
}
