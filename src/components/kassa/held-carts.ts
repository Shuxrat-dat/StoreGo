import type { CartLine } from "./cart";

// Отложенный чек (H5, D96): корзина откладывается на этой кассе (localStorage), до MAX_HELD штук, отдельно для каждой смены
// и кассира. Это ещё не продажа: сервер ничего не знает, остатки не меняются. Без React — покрыто тестами.

export const MAX_HELD = 5;

export type HeldCart<C> = { id: string; savedAt: string; lines: CartLine[]; customer: C | null };

// Ключ хранения: кассир и смена. Новая смена — новый список; при закрытии смены список удаляется.
export const heldKey = (userId: string, shiftId: string) => `storego.held.${userId}.${shiftId}`;

// Отложить текущую корзину. Пустую не откладываем; список полон — null (кнопка на кассе в этом случае неактивна).
export function holdCart<C>(list: HeldCart<C>[], cart: { lines: CartLine[]; customer: C | null }, now: Date, id: string): HeldCart<C>[] | null {
  if (cart.lines.length === 0 || list.length >= MAX_HELD) return null;
  return [...list, { id, savedAt: now.toISOString(), lines: cart.lines, customer: cart.customer }];
}

// Вернуть отложенную корзину. Если в кассе уже что-то набрано, текущая корзина встаёт на место возвращаемой (обмен):
// список не растёт, лимит не нарушается.
export function takeCart<C>(
  list: HeldCart<C>[],
  id: string,
  current: { lines: CartLine[]; customer: C | null },
  now: Date,
  newId: string,
): { list: HeldCart<C>[]; restored: HeldCart<C> } | null {
  const restored = list.find((h) => h.id === id);
  if (!restored) return null;
  const rest = list.filter((h) => h.id !== id);
  const swapped = current.lines.length > 0 ? [...rest, { id: newId, savedAt: now.toISOString(), lines: current.lines, customer: current.customer }] : rest;
  return { list: swapped, restored };
}

export const removeHeld = <C>(list: HeldCart<C>[], id: string): HeldCart<C>[] => list.filter((h) => h.id !== id);

// Хранилище браузера для useSyncExternalStore: чтение строки, запись и подписка (своя запись и другие вкладки).
const listeners = new Set<() => void>();

export function subscribeHeld(onChange: () => void): () => void {
  listeners.add(onChange);
  window.addEventListener("storage", onChange);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener("storage", onChange);
  };
}

export function readHeldRaw(key: string | null): string | null {
  if (!key) return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeHeld<C>(key: string, list: HeldCart<C>[]): void {
  try {
    if (list.length > 0) window.localStorage.setItem(key, JSON.stringify(list));
    else window.localStorage.removeItem(key);
  } catch {
    // Хранилище браузера недоступно: отложить чек на этой кассе не получится.
  }
  for (const notify of listeners) notify();
}

const isLine = (v: unknown): v is CartLine => {
  if (typeof v !== "object" || v === null) return false;
  const l = v as Record<string, unknown>;
  return (
    typeof l.productId === "string" &&
    typeof l.qtyMilli === "number" &&
    Number.isInteger(l.qtyMilli) &&
    l.qtyMilli > 0 &&
    (l.packageId === undefined || l.packageId === null || typeof l.packageId === "string") &&
    (l.price === undefined || typeof l.price === "string")
  );
};

// Разбор сохранённого списка: повреждённые или чужие данные отбрасываются, а не ломают кассу.
export function parseHeld<C>(raw: string | null): HeldCart<C>[] {
  if (!raw) return [];
  try {
    const data: unknown = JSON.parse(raw);
    if (!Array.isArray(data)) return [];
    return data
      .filter(
        (h): h is HeldCart<C> =>
          typeof h === "object" &&
          h !== null &&
          typeof (h as HeldCart<C>).id === "string" &&
          typeof (h as HeldCart<C>).savedAt === "string" &&
          Array.isArray((h as HeldCart<C>).lines) &&
          (h as HeldCart<C>).lines.length > 0 &&
          (h as HeldCart<C>).lines.every(isLine),
      )
      .slice(0, MAX_HELD);
  } catch {
    return [];
  }
}
