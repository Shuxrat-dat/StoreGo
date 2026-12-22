// Ширина ленты чека (58 или 80 мм) запоминается в браузере моноблока, чтобы кассир не переключал её на каждом чеке.
// По умолчанию 80 мм (самая частая лента); при ошибке доступа к хранилищу работаем без запоминания.
export type PrintWidth = "58" | "80";
export const PRINT_WIDTH_KEY = "storego.printWidth";
export const DEFAULT_PRINT_WIDTH: PrintWidth = "80";

type StorageLike = Pick<Storage, "getItem" | "setItem">;

export function parsePrintWidth(value: string | null | undefined): PrintWidth {
  return value === "58" || value === "80" ? value : DEFAULT_PRINT_WIDTH;
}

export function loadPrintWidth(storage?: StorageLike): PrintWidth {
  try {
    const s = storage ?? window.localStorage;
    return parsePrintWidth(s.getItem(PRINT_WIDTH_KEY));
  } catch {
    return DEFAULT_PRINT_WIDTH;
  }
}

export function savePrintWidth(width: PrintWidth, storage?: StorageLike): void {
  try {
    (storage ?? window.localStorage).setItem(PRINT_WIDTH_KEY, width);
  } catch {
    /* хранилище недоступно: выбор действует до закрытия окна чека */
  }
}
