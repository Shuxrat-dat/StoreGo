import { Prisma } from "@/generated/prisma/client";
import type { TenantTx } from "@/lib/tenant-context";

// Продажи и возвраты магазина за период [from; to] (дни по Ташкенту). Возврат относится ко дню оформления возврата,
// как в Telegram-отчёте (notifications/report.ts). Себестоимость — cost_at_sale из чека: новый приход прошлые чеки не меняет.
// cost_at_sale <= 0 — себестоимость не указана (unknown).
type Sums = { rev: Prisma.Decimal; cost: Prisma.Decimal; unknown: bigint };
export type DayRow = Sums & { day: string; docs: bigint };
export type ProductRow = Sums & { pid: string; name: string; unit_code: string; qty: Prisma.Decimal };

const saleDay = Prisma.sql`(s.created_at AT TIME ZONE 'Asia/Tashkent')::date`;
const refundDay = Prisma.sql`(r.created_at AT TIME ZONE 'Asia/Tashkent')::date`;

// Потери за период по себестоимости (H3, D94): списания и разница ревизий (недостача минус излишек). Положительное число — потеря.
export const lossesInRange = (tx: TenantTx, storeId: string, from: string, to: string) =>
  tx.$queryRaw<{ losses: Prisma.Decimal | null }[]>`
    SELECT sum(-m.qty * coalesce(m.unit_cost, 0)) AS losses
    FROM stock_movements m
    WHERE m.store_id = ${storeId}::uuid
      AND ((m.type = 'WRITE_OFF' AND m.ref_type = 'write_off') OR (m.type = 'ADJUST' AND m.ref_type = 'stocktake'))
      AND (m.created_at AT TIME ZONE 'Asia/Tashkent')::date BETWEEN ${from}::date AND ${to}::date`;

export const salesByDay = (tx: TenantTx, storeId: string, from: string, to: string) =>
  tx.$queryRaw<DayRow[]>`
    SELECT ${saleDay}::text AS day, count(DISTINCT s.id) AS docs,
           COALESCE(sum(si.line_total), 0) AS rev, COALESCE(sum(si.qty * si.cost_at_sale), 0) AS cost,
           count(*) FILTER (WHERE si.cost_at_sale <= 0) AS unknown
    FROM sales s JOIN sale_items si ON si.sale_id = s.id
    WHERE s.store_id = ${storeId}::uuid AND ${saleDay} BETWEEN ${from}::date AND ${to}::date
    GROUP BY 1`;

export const refundsByDay = (tx: TenantTx, storeId: string, from: string, to: string) =>
  tx.$queryRaw<DayRow[]>`
    SELECT ${refundDay}::text AS day, count(DISTINCT r.id) AS docs,
           COALESCE(sum(ri.line_total), 0) AS rev, COALESCE(sum(ri.qty * ri.cost_at_sale), 0) AS cost,
           count(*) FILTER (WHERE ri.cost_at_sale <= 0) AS unknown
    FROM refunds r JOIN refund_items ri ON ri.refund_id = r.id
    WHERE r.store_id = ${storeId}::uuid AND ${refundDay} BETWEEN ${from}::date AND ${to}::date
    GROUP BY 1`;

export const salesByProduct = (tx: TenantTx, storeId: string, from: string, to: string) =>
  tx.$queryRaw<ProductRow[]>`
    SELECT si.product_id AS pid, p.name, un.code AS unit_code, sum(si.qty * si.unit_qty) AS qty,
           sum(si.line_total) AS rev, sum(si.qty * si.cost_at_sale) AS cost,
           count(*) FILTER (WHERE si.cost_at_sale <= 0) AS unknown
    FROM sales s
    JOIN sale_items si ON si.sale_id = s.id
    JOIN products p ON p.id = si.product_id
    JOIN units un ON un.id = p.unit_id
    WHERE s.store_id = ${storeId}::uuid AND ${saleDay} BETWEEN ${from}::date AND ${to}::date
    GROUP BY si.product_id, p.name, un.code`;

export const refundsByProduct = (tx: TenantTx, storeId: string, from: string, to: string) =>
  tx.$queryRaw<Pick<ProductRow, "pid" | "qty" | "rev" | "cost" | "unknown">[]>`
    SELECT ri.product_id AS pid, sum(ri.qty * ri.unit_qty) AS qty, sum(ri.line_total) AS rev, sum(ri.qty * ri.cost_at_sale) AS cost,
           count(*) FILTER (WHERE ri.cost_at_sale <= 0) AS unknown
    FROM refunds r JOIN refund_items ri ON ri.refund_id = r.id
    WHERE r.store_id = ${storeId}::uuid AND ${refundDay} BETWEEN ${from}::date AND ${to}::date
    GROUP BY ri.product_id`;
