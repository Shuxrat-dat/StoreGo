import { Prisma } from "@/generated/prisma/client";
import type { TenantTx } from "@/lib/tenant-context";

// Прогноз закупки: на сколько дней хватает остатка и сколько докупить. Считается по реальным продажам магазина
// (движения SALE минус RETURN) за последние 14 дней по Ташкенту. Идея — inventory/forecast.py из CafePos.
// Все количества и деньги — Decimal (не float). Расчёт (computeForecast) — чистая функция без базы, проверяется тестами.

export const WINDOW_DAYS = 14; // за какой период смотрим продажи
export const MIN_DAYS_OF_DATA = 3; // меньше дней с продажами — прогноз по скорости не строим, остаётся только минимальный остаток
export const COVER_DAYS = 7; // на сколько дней вперёд предлагаем закупить
export const BOOST_SHOWN_FROM = 20; // «в выходные продаётся больше» учитываем от этого процента
const CRITICAL_DAYS = 2;
const SOON_DAYS = 5;

export type ForecastLevel = "out" | "critical" | "soon" | "ok";

export type ForecastProduct = {
  id: string;
  name: string;
  unitCode: string;
  allowsFraction: boolean;
  stock: Prisma.Decimal;
  minStock: Prisma.Decimal;
  avgCost: Prisma.Decimal;
};
// Проданное за день по товару (за вычетом возвратов). date — YYYY-MM-DD по Ташкенту.
export type SoldDay = { date: string; productId: string; qty: Prisma.Decimal };

export type ForecastItem = {
  productId: string;
  name: string;
  unitCode: string;
  stock: string;
  // На сколько дней хватает остатка (дробное, "1.67"); null — скорость продаж неизвестна.
  daysLeft: string | null;
  level: Exclude<ForecastLevel, "ok">;
  suggest: string;
  // Примерная стоимость закупки по средней себестоимости; null — себестоимость товара неизвестна (0), сумму не придумываем.
  cost: string | null;
  weekendBoost: number | null;
};
export type Forecast = { enough: boolean; operatingDays: number; items: ForecastItem[] };

const D = (v: string | number | Prisma.Decimal) => new Prisma.Decimal(v);
const ZERO = D(0);

// Выходные магазина — суббота и воскресенье (допущение, DECISIONS D82).
const isWeekend = (isoDate: string) => {
  const day = new Date(`${isoDate}T00:00:00Z`).getUTCDay();
  return day === 0 || day === 6;
};

// Округление закупки вверх: штучные — до целого; дробные — до 0,5 при малых количествах и до целого при больших.
export function roundUpQty(value: Prisma.Decimal, allowsFraction: boolean): Prisma.Decimal {
  if (value.lte(0)) return ZERO;
  if (!allowsFraction || value.gte(10)) return value.ceil();
  return value.mul(2).ceil().div(2);
}

const LEVEL_ORDER: Record<Exclude<ForecastLevel, "ok">, number> = { out: 0, critical: 1, soon: 2 };

export function computeForecast(products: ForecastProduct[], sold: SoldDay[], operatingDates: string[]): Forecast {
  const days = [...new Set(operatingDates)];
  const operatingDays = days.length;
  const enough = operatingDays >= MIN_DAYS_OF_DATA;
  const weekendDays = days.filter(isWeekend).length;
  const weekdayDays = operatingDays - weekendDays;

  const total = new Map<string, Prisma.Decimal>();
  const weekend = new Map<string, Prisma.Decimal>();
  const weekday = new Map<string, Prisma.Decimal>();
  for (const s of sold) {
    const bucket = isWeekend(s.date) ? weekend : weekday;
    bucket.set(s.productId, (bucket.get(s.productId) ?? ZERO).plus(s.qty));
    total.set(s.productId, (total.get(s.productId) ?? ZERO).plus(s.qty));
  }

  const items: ForecastItem[] = [];
  // Остаток в днях числом — только для сортировки (в результат попадает строкой daysLeft).
  const daysById = new Map<string, Prisma.Decimal | null>();
  for (const p of products) {
    const sum = total.get(p.id) ?? ZERO;
    const soldAny = total.has(p.id);
    // В списке только товары, которые продавались за период или у которых задан минимум: остальное — каталог, а не склад.
    if (!soldAny && p.minStock.lte(0)) continue;

    // Скорость продаж = проданное / дни с продажами магазина; делим в самом конце, чтобы не копить погрешность.
    const useful = enough && sum.gt(0);
    const daysLeft = useful ? p.stock.mul(operatingDays).div(sum) : null;

    let boost: number | null = null;
    if (enough && weekendDays >= 2 && weekdayDays >= 2) {
      const we = (weekend.get(p.id) ?? ZERO).div(weekendDays);
      const wd = (weekday.get(p.id) ?? ZERO).div(weekdayDays);
      if (wd.gt(0)) {
        const percent = we.div(wd).minus(1).mul(100).round().toNumber();
        boost = percent >= BOOST_SHOWN_FROM ? percent : null;
      }
    }

    let level: ForecastLevel;
    if (p.stock.lte(0)) level = "out";
    else if ((p.minStock.gt(0) && p.stock.lte(p.minStock)) || (daysLeft !== null && daysLeft.lte(CRITICAL_DAYS))) level = "critical";
    else if (daysLeft !== null && daysLeft.lte(SOON_DAYS)) level = "soon";
    else level = "ok";
    if (level === "ok") continue;

    // Потребность на COVER_DAYS дней; выходные учитываем мягко (они 2 дня из 7): коэффициент (300 + процент) / 300.
    let need = useful ? sum.mul(COVER_DAYS).mul(300 + (boost ?? 0)).div(D(operatingDays).mul(300)).minus(p.stock) : p.stock.negated();
    if (p.minStock.gt(0)) need = Prisma.Decimal.max(need, p.minStock.mul(2).minus(p.stock));
    const suggest = roundUpQty(need, p.allowsFraction);
    if (suggest.lte(0)) continue;

    items.push({
      productId: p.id,
      name: p.name,
      unitCode: p.unitCode,
      stock: p.stock.toFixed(3),
      daysLeft: daysLeft ? daysLeft.toFixed(2) : null,
      level,
      suggest: suggest.toFixed(3),
      cost: p.avgCost.gt(0) ? suggest.mul(p.avgCost).toFixed(2) : null,
      weekendBoost: boost,
    });
    daysById.set(p.id, daysLeft);
  }

  // Сначала самое срочное: закончилось, критично, скоро; внутри — у кого остатка на меньше дней, затем по названию.
  items.sort((a, b) => {
    const da = daysById.get(a.productId) ?? null;
    const db = daysById.get(b.productId) ?? null;
    const byDays = da && db ? da.comparedTo(db) : da ? -1 : db ? 1 : 0;
    return LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level] || byDays || a.name.localeCompare(b.name);
  });
  return { enough, operatingDays, items };
}

// Данные магазина за период [from; to] (даты по Ташкенту) и прогноз. Вызывается внутри withTenant (RLS по tenant).
export async function loadForecast(tx: TenantTx, storeId: string, period: { from: string; to: string }): Promise<Forecast> {
  const products = await tx.$queryRaw<
    { id: string; name: string; unit_code: string; allows_fraction: boolean; qty: Prisma.Decimal; min_stock: Prisma.Decimal; avg_cost: Prisma.Decimal }[]
  >`
    SELECT p.id, p.name, u.code AS unit_code, u.allows_fraction, COALESCE(b.qty, 0) AS qty, p.min_stock, p.avg_cost
    FROM products p
    JOIN units u ON u.id = p.unit_id
    LEFT JOIN stock_balances b ON b.product_id = p.id AND b.store_id = ${storeId}::uuid
    WHERE p.is_active`;
  const sold = await tx.$queryRaw<{ d: string; pid: string; qty: Prisma.Decimal }[]>`
    SELECT (m.created_at AT TIME ZONE 'Asia/Tashkent')::date::text AS d, m.product_id AS pid, -sum(m.qty) AS qty
    FROM stock_movements m
    WHERE m.store_id = ${storeId}::uuid AND m.type IN ('SALE', 'RETURN')
      AND (m.created_at AT TIME ZONE 'Asia/Tashkent')::date BETWEEN ${period.from}::date AND ${period.to}::date
    GROUP BY 1, 2`;
  const days = await tx.$queryRaw<{ d: string }[]>`
    SELECT DISTINCT (m.created_at AT TIME ZONE 'Asia/Tashkent')::date::text AS d
    FROM stock_movements m
    WHERE m.store_id = ${storeId}::uuid AND m.type = 'SALE'
      AND (m.created_at AT TIME ZONE 'Asia/Tashkent')::date BETWEEN ${period.from}::date AND ${period.to}::date`;

  return computeForecast(
    products.map((p) => ({
      id: p.id,
      name: p.name,
      unitCode: p.unit_code,
      allowsFraction: p.allows_fraction,
      stock: p.qty,
      minStock: p.min_stock,
      avgCost: p.avg_cost,
    })),
    sold.map((s) => ({ date: s.d, productId: s.pid, qty: s.qty })),
    days.map((d) => d.d),
  );
}
