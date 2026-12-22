// Ловля кода со сканера на всём экране кассы. Сканер (USB или Bluetooth в режиме HID) для системы — клавиатура:
// он «печатает» код очень быстро и заканчивает Enter или Tab. Человек так быстро не печатает, поэтому
// быстрая серия символов с завершением считается сканом, даже если курсор не в поле поиска.
// Чистая логика без React и DOM — покрыта тестами.

// Пауза между символами, после которой набор считается новым. Сканеры печатают за единицы-десятки мс, Bluetooth — медленнее.
export const SCAN_GAP_MS = 80;
// Короче этого кода не бывает; защита от случайных нажатий.
export const SCAN_MIN_LENGTH = 4;
export const SCAN_MAX_LENGTH = 64;

export type CaptureState = { buffer: string; lastAt: number };
export const EMPTY_CAPTURE: CaptureState = { buffer: "", lastAt: 0 };

export type CaptureResult = {
  state: CaptureState;
  // Готовый код, если нажатием завершён скан.
  code?: string;
  // Нужно ли погасить это нажатие (Enter/Tab скана не должен «нажимать» кнопку под фокусом).
  consume: boolean;
};

export type CaptureKey = { key: string; ctrl: boolean; alt: boolean; meta: boolean };

// Один шаг: новое нажатие `key` в момент `now`.
export function feedKey(state: CaptureState, k: CaptureKey, now: number): CaptureResult {
  if (k.ctrl || k.alt || k.meta) return { state: EMPTY_CAPTURE, consume: false };
  const fresh = now - state.lastAt <= SCAN_GAP_MS ? state : EMPTY_CAPTURE;

  if (k.key === "Enter" || k.key === "Tab") {
    if (fresh.buffer.length >= SCAN_MIN_LENGTH) {
      return { state: EMPTY_CAPTURE, code: fresh.buffer, consume: true };
    }
    return { state: EMPTY_CAPTURE, consume: false };
  }
  if (k.key.length !== 1) return { state, consume: false }; // Shift, CapsLock и т.п. не рвут серию
  const buffer = (fresh.buffer + k.key).slice(0, SCAN_MAX_LENGTH);
  return { state: { buffer, lastAt: now }, consume: false };
}

// Нажатия в полях ввода обрабатывает само поле (поиск ловит Enter сам), глобально их не трогаем.
export function isEditableTarget(el: { tagName?: string; isContentEditable?: boolean } | null): boolean {
  if (!el) return false;
  const tag = el.tagName?.toUpperCase();
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable === true;
}
