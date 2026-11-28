import { Prisma } from "@/generated/prisma/client";
import { AppError } from "@/lib/errors";
import { assertCan, can } from "@/lib/permissions";
import { withTenant, type TenantTx } from "@/lib/tenant-context";
import type { CurrentUser } from "@/modules/auth/service";
import { recordAudit } from "@/modules/audit/service";
import { isQuantityAllowed } from "@/modules/catalog/schema";
import { detectLowStock, tryEnqueueEvent, type EventPayload } from "@/modules/notifications/events";
import { applyMovement, lockNumbering, lockProduct } from "./queries";
import { createWriteOffSchema, type WriteOffReason } from "./writeoff-schema";

// Списание товара (H3, D94). Списывают владелец, администратор и кладовщик (stock.manage). Остаток уменьшается движением
// WRITE_OFF по средней себестоимости; документ не правится (ошибку исправляют приходом или ревизией). Каждое списание —
// в журнал действий и в Telegram владельцу и администратору. Сумма видна тем, у кого есть cost.view.

const ZERO = new Prisma.Decimal(0);

const isUniqueViolation = (e: unknown) =>
  typeof e === "object" && e !== null && (e as { code?: string }).code === "P2002";

const include = { product: { select: { name: true, unit: { select: { code: true } } } } } as const;
type Row = Prisma.WriteOffGetPayload<{ include: typeof include }>;

function toDto(actor: CurrentUser, r: Row, by: string) {
  return {
    id: r.id,
    number: r.number,
    clientUuid: r.clientUuid,
    productId: r.productId,
    name: r.product.name,
    unitCode: r.product.unit.code,
    qty: r.qty.toFixed(3),
    reason: r.reason as WriteOffReason,
    note: r.note,
    createdAt: r.createdAt.toISOString(),
    createdBy: by,
    ...(can(actor, "cost.view") ? { unitCost: r.unitCost.toFixed(2), totalCost: r.totalCost.toFixed(2) } : {}),
  };
}

async function nameOf(tx: TenantTx, userId: string) {
  return (await tx.user.findUnique({ where: { id: userId }, select: { fullName: true } }))?.fullName ?? "";
}

// Повтор того же списания возвращает его; чужой client_uuid — конфликт.
async function replay(tx: TenantTx, actor: CurrentUser, clientUuid: string) {
  const row = await tx.writeOff.findUnique({ where: { tenantId_clientUuid: { tenantId: actor.tenantId, clientUuid } }, include });
  if (!row) return null;
  if (row.createdBy !== actor.id) throw new AppError("CONFLICT", "clientUuid already used");
  return { writeOff: toDto(actor, row, await nameOf(tx, row.createdBy)), created: false };
}

export async function createWriteOff(actor: CurrentUser, raw: unknown) {
  assertCan(actor, "stock.manage");
  if (!actor.storeId) throw new AppError("VALIDATION_ERROR", "User has no store");
  const storeId = actor.storeId;
  const input = createWriteOffSchema.parse(raw);
  const qty = new Prisma.Decimal(input.qty);
  if (qty.lte(ZERO)) throw new AppError("VALIDATION_ERROR", "Quantity must be positive");
  const pending: EventPayload[] = [];
  try {
    const result = await withTenant(actor.tenantId, async (tx) => {
      const again = await replay(tx, actor, input.clientUuid);
      if (again) return again;
      const product = await lockProduct(tx, input.productId);
      if (!product || product.archived_at) throw new AppError("NOT_FOUND", "Product not found");
      if (!isQuantityAllowed(product.allows_fraction, input.qty)) throw new AppError("VALIDATION_ERROR", "Quantity is not allowed for the product unit");
      const unitCost = new Prisma.Decimal(product.avg_cost);
      const totalCost = qty.mul(unitCost).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

      await lockNumbering(tx, actor.tenantId, "write_off");
      const last = await tx.writeOff.aggregate({ _max: { number: true } });
      const row = await tx.writeOff.create({
        data: {
          tenantId: actor.tenantId,
          storeId,
          number: (last._max.number ?? 0) + 1,
          clientUuid: input.clientUuid,
          productId: input.productId,
          qty,
          reason: input.reason,
          note: input.note?.trim() || null,
          unitCost,
          totalCost,
          createdBy: actor.id,
        },
        include,
      });
      await applyMovement(tx, {
        tenantId: actor.tenantId,
        storeId,
        productId: input.productId,
        type: "WRITE_OFF",
        qty: qty.negated(),
        unitCost,
        refType: "write_off",
        refId: row.id,
        createdBy: actor.id,
      });
      const details = { number: row.number, name: row.product.name, qty: qty.toFixed(3), reason: input.reason, totalCost: totalCost.toFixed(2) };
      await recordAudit(tx, actor, { action: "stock.write_off", entity: "write_off", entityId: row.id, details });
      pending.push({ event: "write_off", ...details, unitCode: row.product.unit.code, note: row.note, by: actor.fullName });
      pending.push(...(await detectLowStock(tx, storeId, new Map([[input.productId, qty]]))));
      return { writeOff: toDto(actor, row, actor.fullName), created: true };
    });
    if (result.created) for (const e of pending) await tryEnqueueEvent(actor.tenantId, storeId, e);
    return result;
  } catch (e) {
    // Две одновременные отправки одного списания: вторая получает уже созданное.
    if (isUniqueViolation(e)) {
      const again = await withTenant(actor.tenantId, (tx) => replay(tx, actor, input.clientUuid));
      if (again) return again;
    }
    throw e;
  }
}

// Последние 50 списаний магазина.
export async function listWriteOffs(actor: CurrentUser) {
  assertCan(actor, "stock.manage");
  if (!actor.storeId) return { items: [] };
  const storeId = actor.storeId;
  return withTenant(actor.tenantId, async (tx) => {
    const rows = await tx.writeOff.findMany({ where: { storeId }, orderBy: { number: "desc" }, take: 50, include });
    const users = await tx.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.createdBy))] } }, select: { id: true, fullName: true } });
    const names = new Map(users.map((u) => [u.id, u.fullName]));
    return { items: rows.map((r) => toDto(actor, r, names.get(r.createdBy) ?? "")) };
  });
}
