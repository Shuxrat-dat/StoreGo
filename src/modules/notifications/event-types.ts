// Виды мгновенных уведомлений и правила по ролям. Чистая логика без базы и Telegram: используется и ботом, и страницей настроек.

export const EVENT_TYPES = ["refund", "shift_open", "low_stock", "price_change", "manual_price", "stocktake", "write_off"] as const;
export type EventType = (typeof EVENT_TYPES)[number];

// Кто какое событие получает. Кладовщик — только про остатки (денег и цен ему не показываем); кассир — никогда.
export const EVENT_ROLES: Record<EventType, readonly string[]> = {
  refund: ["OWNER", "ADMIN"],
  shift_open: ["OWNER", "ADMIN"],
  low_stock: ["OWNER", "ADMIN", "STOREKEEPER"],
  price_change: ["OWNER", "ADMIN"],
  // Ручная цена в чеке (G3, D90).
  manual_price: ["OWNER", "ADMIN"],
  // Итог ревизии (H2, D93): в нём суммы по себестоимости — кладовщику не показываем.
  stocktake: ["OWNER", "ADMIN"],
  // Списание товара (H3, D94): с суммой по себестоимости — кладовщику не показываем.
  write_off: ["OWNER", "ADMIN"],
};

export const allowedEventsForRole = (role: string): EventType[] => EVENT_TYPES.filter((e) => EVENT_ROLES[e].includes(role));

// Неизвестные и недоступные роли виды отбрасываются, порядок канонический. Пустой выбор допустим: уведомления выключены.
export function normalizeEvents(events: readonly string[], role: string): EventType[] {
  const allowed = allowedEventsForRole(role);
  return allowed.filter((e) => events.includes(e));
}

export function toggleEvent(events: readonly string[], type: EventType, role: string): EventType[] {
  const current = normalizeEvents(events, role);
  if (!allowedEventsForRole(role).includes(type)) return current;
  return normalizeEvents(current.includes(type) ? current.filter((e) => e !== type) : [...current, type], role);
}
