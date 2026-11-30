import { encodeBarcode, type EncodedBarcode } from "@/lib/barcode-svg";

// Размеры этикетки (E4). Ширина — два варианта владельца (58 и 80 мм), высота вводится по рулону.
// Хранится в браузере компьютера, к которому подключён принтер этикеток (как ширина ленты чека).
export type LabelWidth = "58" | "80";
export type LabelSize = { width: LabelWidth; heightMm: number };

export const DEFAULT_LABEL_SIZE: LabelSize = { width: "58", heightMm: 40 };
export const MIN_HEIGHT_MM = 15;
export const MAX_HEIGHT_MM = 150;
export const MAX_COPIES = 500;
const STORAGE_KEY = "storego.labelSize";

export function parseLabelSize(raw: string | null): LabelSize {
  try {
    const v = raw ? (JSON.parse(raw) as Partial<LabelSize>) : null;
    const width = v?.width === "80" ? "80" : "58";
    const h = Number(v?.heightMm);
    return { width, heightMm: Number.isInteger(h) && h >= MIN_HEIGHT_MM && h <= MAX_HEIGHT_MM ? h : DEFAULT_LABEL_SIZE.heightMm };
  } catch {
    return DEFAULT_LABEL_SIZE;
  }
}

// Чтение сохранённого размера для useSyncExternalStore: строка из браузера (на сервере — null, размер по умолчанию).
const CHANGE_EVENT = "storego-label-size";

export function readLabelSizeRaw(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

export function subscribeLabelSize(onChange: () => void): () => void {
  window.addEventListener("storage", onChange);
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(CHANGE_EVENT, onChange);
  };
}

export function saveLabelSize(size: LabelSize): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(size));
  } catch {
    // Хранилище браузера недоступно — размер просто не запомнится.
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

// Точка термопринтера 203 dpi ≈ 0,125 мм: ширина модуля штрихкода — целое число точек (не больше 3), иначе полосы
// получаются разной толщины и сканер читает хуже.
const DOT_MM = 0.125;

export type LabelLayout = {
  widthMm: number;
  heightMm: number;
  padXMm: number;
  padYMm: number;
  nameMm: number;
  priceMm: number;
  pluMm: number;
  barcode: (EncodedBarcode & { moduleMm: number; heightMm: number; digitsMm: number }) | null;
};

export function labelLayout(size: LabelSize, code: string | null): LabelLayout {
  const widthMm = Number(size.width);
  const heightMm = size.heightMm;
  const padXMm = size.width === "80" ? 4 : 2.5;
  const padYMm = 1.5;
  const k = heightMm / 40;
  const base = { widthMm, heightMm, padXMm, padYMm, nameMm: 3.6 * Math.min(k, 1.4), priceMm: 5.2 * Math.min(k, 1.6), pluMm: 3 * Math.min(k, 1.3) };
  if (!code) return { ...base, barcode: null };
  const encoded = encodeBarcode(code);
  const total = encoded.modules.length + encoded.quiet * 2;
  const dots = Math.max(1, Math.min(3, Math.floor((widthMm - padXMm * 2) / total / DOT_MM)));
  return {
    ...base,
    barcode: { ...encoded, moduleMm: dots * DOT_MM, heightMm: Math.max(7, heightMm * 0.32), digitsMm: 2.6 * Math.min(k, 1.3) },
  };
}
