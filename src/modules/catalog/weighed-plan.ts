// Подготовка весовых товаров (часть 2 и 1): подбор категории по названию и план номеров PLU.
// Чистые функции без базы: страница считает предпросмотр в браузере, сервер при записи проверяет всё заново.

export const MAX_PLU = 9999; // shortcut: предел весов не подтверждён документацией — проверить по документации весов.
export const RESERVED_PLU: readonly number[] = [9999]; // 9999 — тестовый PLU на весах

// Группы и категории StoreGo, в которые они попадают (существующие названия из боевой базы; «Фрукты» создаётся, если её нет).
export const GROUPS = {
  meat: "Мясо, полуфабрикаты, консервы",
  dairy: "Молочные продукты",
  sweets: "Печенье, вафли, торты",
  fruit: "Фрукты",
} as const;
export type GroupKey = keyof typeof GROUPS;

const RULES: Array<[GroupKey, RegExp]> = [
  ["fruit", /(анор|олма|мандарин|lemon|лимон|яблок|груш|банан)/i],
  ["dairy", /(сыр|гоуда|gouda)/i],
  ["sweets", /(печень|pishiriq|медовик|рулет|творожн|шоколад)/i],
  ["meat", /(колбас|сосис|сос(\s|$)|servelat|ичак|индейк|говяж|кури|любител|lyubiel|завтрак|украинс|team|бахт)/i],
];

// Категория по названию. null — не угадывать: товар идёт в список «нужно решить владельцу».
export function suggestGroup(name: string): GroupKey | null {
  const hit = RULES.filter(([, re]) => re.test(name.trim()));
  return hit.length === 1 ? hit[0][0] : null;
}

export type PlanProduct = { id: string; name: string; plu: string | null; categoryKey: string };
export type PlanOptions = {
  start?: number; // первый номер первого диапазона
  size?: number; // сколько номеров в диапазоне категории
  order?: string[]; // порядок категорий; остальные по алфавиту
  ranges?: Record<string, { from: number }>; // свой первый номер для категории
  taken?: Iterable<number>; // номера, занятые товарами вне списка
};
export type PlanRow = { id: string; name: string; categoryKey: string; plu: number | null; reason?: "NO_ROOM" | "KEPT" };

const byName = (a: string, b: string) => a.localeCompare(b, "ru", { sensitivity: "base" });

// Назначает следующий свободный номер внутри диапазона категории, товары по алфавиту. Уже назначенные не меняются (KEPT).
export function planPlu(products: PlanProduct[], opts: PlanOptions = {}): PlanRow[] {
  const size = opts.size ?? 100;
  const used = new Set<number>([...RESERVED_PLU, ...(opts.taken ?? [])]);
  for (const p of products) if (p.plu) used.add(Number(p.plu));

  const order = opts.order ?? [];
  const keys = [...new Set(products.map((p) => p.categoryKey))].sort((a, b) => {
    const ia = order.indexOf(a);
    const ib = order.indexOf(b);
    if (ia >= 0 || ib >= 0) return (ia < 0 ? 1e9 : ia) - (ib < 0 ? 1e9 : ib);
    return byName(a, b);
  });

  const out = new Map<string, PlanRow>();
  keys.forEach((key, i) => {
    const from = opts.ranges?.[key]?.from ?? (opts.start ?? 100) + i * size;
    const to = Math.min(from + size - 1, MAX_PLU);
    let next = from;
    for (const p of products.filter((x) => x.categoryKey === key).sort((a, b) => byName(a.name, b.name))) {
      if (p.plu) {
        out.set(p.id, { id: p.id, name: p.name, categoryKey: key, plu: Number(p.plu), reason: "KEPT" });
        continue;
      }
      while (next <= to && used.has(next)) next++;
      if (next > to) {
        out.set(p.id, { id: p.id, name: p.name, categoryKey: key, plu: null, reason: "NO_ROOM" });
        continue;
      }
      used.add(next);
      out.set(p.id, { id: p.id, name: p.name, categoryKey: key, plu: next++ });
    }
  });
  return products.map((p) => out.get(p.id)!);
}

// Список «Весовые товары: PLU»: поиск по названию и номеру, фильтр по категории, сортировка по PLU или названию.
export type PluItem = { id: string; name: string; plu: number; category: string; price: string; imageUrl: string | null };
export type PluFilter = { q?: string; category?: string; sort?: "plu" | "name" };

export function filterPluItems(items: PluItem[], f: PluFilter): PluItem[] {
  const q = (f.q ?? "").trim().toLowerCase();
  const out = items.filter((i) => (!f.category || i.category === f.category) && (!q || i.name.toLowerCase().includes(q) || String(i.plu).startsWith(q)));
  return out.sort((a, b) => (f.sort === "name" ? byName(a.name, b.name) : a.plu - b.plu));
}
