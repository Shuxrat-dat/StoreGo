import { Prisma } from "@/generated/prisma/client";
import { AppError } from "@/lib/errors";
import { assertCan } from "@/lib/permissions";
import { withTenant, type TenantTx } from "@/lib/tenant-context";
import type { CurrentUser } from "@/modules/auth/service";
import { assertTenantFeature } from "@/modules/tenants/service";
import { boosterIdSchema, createBoosterSchema, updateBoosterSchema } from "./boosters-schema";

// Ускорители монет (K2b, D70), тариф BUSINESS и выше. Множитель начисления на выбранные товары в датах с ... по ... включительно
// по времени Ташкента. Два ускорителя на один товар не складываются и не перемножаются: берётся самый выгодный для клиента.
// Ускорители не удаляются: их выключают или они истекают по дате.

// Сегодняшняя дата по Ташкенту (YYYY-MM-DD): по ней проверяется действие ускорителя.
export const tashkentToday = (now: Date = new Date()): string => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tashkent", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);

const dateOnly = (d: Date) => d.toISOString().slice(0, 10);
const asDate = (v: string) => new Date(`${v}T00:00:00Z`);

const include = { products: { include: { product: { select: { id: true, name: true } } } } } as const;
type Row = Prisma.CoinBoosterGetPayload<{ include: typeof include }>;

// ACTIVE — действует сейчас; SCHEDULED — ещё не началась; EXPIRED — закончилась; OFF — выключен владельцем.
export type BoosterStatus = "ACTIVE" | "SCHEDULED" | "EXPIRED" | "OFF";

function statusOf(row: { isActive: boolean; startsOn: Date; endsOn: Date }, today: string): BoosterStatus {
  if (!row.isActive) return "OFF";
  if (dateOnly(row.endsOn) < today) return "EXPIRED";
  if (dateOnly(row.startsOn) > today) return "SCHEDULED";
  return "ACTIVE";
}

function toDto(row: Row, today: string) {
  return {
    id: row.id,
    title: row.title,
    multiplier: row.multiplier.toFixed(1),
    startsOn: dateOnly(row.startsOn),
    endsOn: dateOnly(row.endsOn),
    isActive: row.isActive,
    status: statusOf(row, today),
    products: row.products.map((p) => ({ id: p.product.id, name: p.product.name })).sort((a, b) => a.name.localeCompare(b.name)),
  };
}
export type BoosterDto = ReturnType<typeof toDto>;

// Для кассы и чека: какой множитель (в десятых) действует сегодня на каждый товар и под каким названием. Самый выгодный для клиента.
export async function activeBoosters(tx: TenantTx, productIds: string[], today: string = tashkentToday()) {
  const result = new Map<string, { multiplierTenths: number; title: string }>();
  if (productIds.length === 0) return result;
  const rows = await tx.coinBoosterProduct.findMany({
    where: { productId: { in: productIds }, booster: { isActive: true, startsOn: { lte: asDate(today) }, endsOn: { gte: asDate(today) } } },
    select: { productId: true, booster: { select: { title: true, multiplier: true } } },
  });
  for (const r of rows) {
    const tenths = Math.round(r.booster.multiplier.toNumber() * 10);
    const best = result.get(r.productId);
    if (!best || tenths > best.multiplierTenths) result.set(r.productId, { multiplierTenths: tenths, title: r.booster.title });
  }
  return result;
}

// Список: владелец видит все (с состоянием), касса (customers.use) — только действующие сегодня.
export async function listBoosters(actor: CurrentUser, opts: { all?: boolean } = {}) {
  const all = opts.all === true;
  assertCan(actor, all ? "customers.edit" : "customers.use");
  const today = tashkentToday();
  return withTenant(actor.tenantId, async (tx) => {
    await assertTenantFeature(tx, actor.tenantId, "customers");
    const rows = await tx.coinBooster.findMany({
      where: all ? {} : { isActive: true, startsOn: { lte: asDate(today) }, endsOn: { gte: asDate(today) } },
      orderBy: [{ startsOn: "desc" }, { title: "asc" }],
      include,
    });
    return { items: rows.map((r) => toDto(r, today)) };
  });
}

async function assertProducts(tx: TenantTx, productIds: string[]) {
  const found = await tx.product.count({ where: { id: { in: productIds } } });
  if (found !== productIds.length) throw new AppError("VALIDATION_ERROR", "Unknown product");
}

export async function createBooster(actor: CurrentUser, raw: unknown) {
  if (actor.role !== "OWNER") throw new AppError("FORBIDDEN", "Forbidden");
  const input = createBoosterSchema.parse(raw);
  const today = tashkentToday();
  return withTenant(actor.tenantId, async (tx) => {
    await assertTenantFeature(tx, actor.tenantId, "customers");
    await assertProducts(tx, input.productIds);
    const created = await tx.coinBooster.create({
      data: {
        tenantId: actor.tenantId,
        title: input.title,
        multiplier: input.multiplier,
        startsOn: asDate(input.startsOn),
        endsOn: asDate(input.endsOn),
        isActive: input.isActive,
      },
    });
    // Товары — отдельным шагом: у связи составной ключ (booster_id, tenant_id), вложенное создание его не принимает.
    await tx.coinBoosterProduct.createMany({ data: input.productIds.map((productId) => ({ boosterId: created.id, productId, tenantId: actor.tenantId })) });
    const row = await tx.coinBooster.findUniqueOrThrow({ where: { id: created.id }, include });
    return toDto(row, today);
  });
}

export async function updateBooster(actor: CurrentUser, rawId: unknown, raw: unknown) {
  if (actor.role !== "OWNER") throw new AppError("FORBIDDEN", "Forbidden");
  const id = boosterIdSchema.parse(rawId);
  const input = updateBoosterSchema.parse(raw);
  const today = tashkentToday();
  return withTenant(actor.tenantId, async (tx) => {
    await assertTenantFeature(tx, actor.tenantId, "customers");
    const current = await tx.coinBooster.findUnique({ where: { id } });
    if (!current) throw new AppError("NOT_FOUND", "Booster not found");
    const startsOn = input.startsOn ?? dateOnly(current.startsOn);
    const endsOn = input.endsOn ?? dateOnly(current.endsOn);
    if (endsOn < startsOn) throw new AppError("VALIDATION_ERROR", "End date is before start date");
    if (input.productIds) {
      await assertProducts(tx, input.productIds);
      await tx.coinBoosterProduct.deleteMany({ where: { boosterId: id } });
      await tx.coinBoosterProduct.createMany({ data: input.productIds.map((productId) => ({ boosterId: id, productId, tenantId: actor.tenantId })) });
    }
    const row = await tx.coinBooster.update({
      where: { id },
      data: {
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.multiplier !== undefined ? { multiplier: input.multiplier } : {}),
        startsOn: asDate(startsOn),
        endsOn: asDate(endsOn),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      },
      include,
    });
    return toDto(row, today);
  });
}
