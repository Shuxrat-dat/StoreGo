import { Prisma } from "@/generated/prisma/client";
import { AppError } from "@/lib/errors";
import { assertCan, can } from "@/lib/permissions";
import { withTenant, type TenantTx } from "@/lib/tenant-context";
import type { CurrentUser } from "@/modules/auth/service";
import { recordAudit } from "@/modules/audit/service";
import { isQuantityAllowed } from "@/modules/catalog/schema";
import { detectLowStock, tryEnqueueEvent, type EventPayload } from "@/modules/notifications/events";
import { applyMovement, lockNumbering, lockProduct } from "./queries";
import { countItemSchema, createStocktakeSchema, productIdSchema, stocktakeIdSchema } from "./stocktake-schema";

// Ревизия (инвентаризация, H2, D93). Считают те, у кого есть право на склад (stock.manage: владелец, администратор, кладовщик);
// проводит и отменяет только владелец или администратор (stock.stocktakePost). Касса во время пересчёта работает: у строки
// хранится учётный остаток на момент подсчёта, и проведение меняет остаток только на разницу «посчитано − учёт тогда».
// Непосчитанные товары не меняются. Одна открытая ревизия на магазин.

const ZERO = new Prisma.Decimal(0);
const MAX_LINES = 5000;

type Status = "DRAFT" | "POSTED" | "CANCELLED";

const isUniqueViolation = (e: unknown) =>
  typeof e === "object" && e !== null && (e as { code?: string }).code === "P2002";

function requireStore(actor: CurrentUser): string {
  if (!actor.storeId) throw new AppError("VALIDATION_ERROR", "User has no store");
  return actor.storeId;
}

// Ревизия этого магазина под блокировкой до конца транзакции: подсчёт и проведение идут по очереди.
async function lockStocktake(tx: TenantTx, id: string, storeId: string) {
  const rows = await tx.$queryRaw<{ id: string; store_id: string; status: Status; number: number; category_id: string | null }[]>`
    SELECT id, store_id, status, number, category_id FROM stocktakes WHERE id = ${id}::uuid FOR UPDATE`;
  const row = rows[0];
  if (!row || row.store_id !== storeId) throw new AppError("NOT_FOUND", "Stocktake not found");
  return row;
}

function requireDraft(status: Status) {
  if (status !== "DRAFT") throw new AppError("CONFLICT", "Stocktake is closed", { reason: "STOCKTAKE_CLOSED", status });
}

async function userNames(tx: TenantTx, ids: (string | null)[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter((v): v is string => !!v))];
  if (unique.length === 0) return new Map();
  const rows = await tx.user.findMany({ where: { id: { in: unique } }, select: { id: true, fullName: true } });
  return new Map(rows.map((r) => [r.id, r.fullName]));
}

// Учётный остаток товара в магазине сейчас (нет строки — 0).
async function bookQty(tx: TenantTx, storeId: string, productId: string): Promise<Prisma.Decimal> {
  const b = await tx.stockBalance.findUnique({ where: { storeId_productId: { storeId, productId } }, select: { qty: true } });
  return b?.qty ?? ZERO;
}

// Товары в охвате ревизии (весь магазин или категория), без архивных.
const scopeWhere = (categoryId: string | null): Prisma.ProductWhereInput => ({ archivedAt: null, ...(categoryId ? { categoryId } : {}) });

export async function listStocktakes(actor: CurrentUser) {
  assertCan(actor, "stock.manage");
  const storeId = requireStore(actor);
  return withTenant(actor.tenantId, async (tx) => {
    const rows = await tx.stocktake.findMany({
      where: { storeId },
      orderBy: { number: "desc" },
      take: 50,
      include: { _count: { select: { items: true } } },
    });
    const categories = await tx.category.findMany({ where: { id: { in: rows.flatMap((r) => (r.categoryId ? [r.categoryId] : [])) } }, select: { id: true, name: true } });
    const catName = new Map(categories.map((c) => [c.id, c.name]));
    const names = await userNames(tx, rows.flatMap((r) => [r.createdBy, r.closedBy]));
    const costs = can(actor, "cost.view");
    return {
      items: rows.map((r) => ({
        id: r.id,
        number: r.number,
        status: r.status as Status,
        category: r.categoryId ? { id: r.categoryId, name: catName.get(r.categoryId) ?? "" } : null,
        createdAt: r.createdAt.toISOString(),
        createdBy: names.get(r.createdBy) ?? "",
        closedAt: r.closedAt?.toISOString() ?? null,
        closedBy: r.closedBy ? (names.get(r.closedBy) ?? "") : null,
        lines: r._count.items,
        ...(costs ? { shortageCost: r.shortageCost?.toFixed(2) ?? null, surplusCost: r.surplusCost?.toFixed(2) ?? null } : {}),
      })),
    };
  });
}

// Категории для выбора охвата ревизии: кладовщику каталог (catalog.edit) не доступен, а выбрать категорию нужно.
export async function listStocktakeCategories(actor: CurrentUser) {
  assertCan(actor, "stock.manage");
  const rows = await withTenant(actor.tenantId, (tx) => tx.category.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }));
  return { items: rows };
}

// Новая ревизия: весь магазин или категория. Если открытая уже есть — 409 STOCKTAKE_OPEN с её id.
export async function createStocktake(actor: CurrentUser, raw: unknown) {
  assertCan(actor, "stock.manage");
  const storeId = requireStore(actor);
  const input = createStocktakeSchema.parse(raw ?? {});
  try {
    return await withTenant(actor.tenantId, async (tx) => {
      if (input.categoryId && !(await tx.category.findUnique({ where: { id: input.categoryId }, select: { id: true } }))) {
        throw new AppError("NOT_FOUND", "Category not found");
      }
      await lockNumbering(tx, actor.tenantId, "stocktake");
      const last = await tx.stocktake.aggregate({ _max: { number: true } });
      const row = await tx.stocktake.create({
        data: { tenantId: actor.tenantId, storeId, number: (last._max.number ?? 0) + 1, categoryId: input.categoryId ?? null, createdBy: actor.id },
        select: { id: true, number: true },
      });
      return row;
    });
  } catch (e) {
    if (!isUniqueViolation(e) && !String(e).includes("stocktakes_one_draft_per_store")) throw e;
    const open = await withTenant(actor.tenantId, (tx) => tx.stocktake.findFirst({ where: { storeId, status: "DRAFT" }, select: { id: true, number: true } }));
    throw new AppError("CONFLICT", "Another stocktake is open", { reason: "STOCKTAKE_OPEN", ...(open ? { stocktakeId: open.id, number: open.number } : {}) });
  }
}

// Ревизия со строками: учёт на момент подсчёта, посчитано, разница; у черновика ещё сколько товаров в охвате не посчитано.
// Сумма разницы (по средней себестоимости, у проведённой — по себестоимости на момент проведения) — только при праве cost.view.
export async function getStocktake(actor: CurrentUser, rawId: unknown) {
  assertCan(actor, "stock.manage");
  const storeId = requireStore(actor);
  const id = stocktakeIdSchema.parse(rawId);
  return withTenant(actor.tenantId, async (tx) => {
    const st = await tx.stocktake.findUnique({
      where: { id },
      include: {
        items: {
          orderBy: { countedAt: "desc" },
          include: { product: { select: { name: true, avgCost: true, unit: { select: { code: true, allowsFraction: true } } } } },
        },
      },
    });
    if (!st || st.storeId !== storeId) throw new AppError("NOT_FOUND", "Stocktake not found");
    const category = st.categoryId ? await tx.category.findUnique({ where: { id: st.categoryId }, select: { id: true, name: true } }) : null;
    const names = await userNames(tx, [st.createdBy, st.closedBy, ...st.items.map((i) => i.countedBy)]);
    const notCounted =
      st.status === "DRAFT" ? await tx.product.count({ where: { ...scopeWhere(st.categoryId), id: { notIn: st.items.map((i) => i.productId) } } }) : null;
    const costs = can(actor, "cost.view");
    let shortage = ZERO;
    let surplus = ZERO;
    const items = st.items.map((i) => {
      const diff = i.countedQty.minus(i.bookQty);
      const cost = i.unitCost ?? i.product.avgCost;
      const diffCost = diff.mul(cost).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
      if (diffCost.lt(ZERO)) shortage = shortage.plus(diffCost.negated());
      else surplus = surplus.plus(diffCost);
      return {
        productId: i.productId,
        name: i.product.name,
        unitCode: i.product.unit.code,
        allowsFraction: i.product.unit.allowsFraction,
        bookQty: i.bookQty.toFixed(3),
        countedQty: i.countedQty.toFixed(3),
        diff: diff.toFixed(3),
        countedAt: i.countedAt.toISOString(),
        countedBy: names.get(i.countedBy) ?? "",
        ...(costs ? { diffCost: diffCost.toFixed(2) } : {}),
      };
    });
    return {
      id: st.id,
      number: st.number,
      status: st.status as Status,
      category,
      createdAt: st.createdAt.toISOString(),
      createdBy: names.get(st.createdBy) ?? "",
      closedAt: st.closedAt?.toISOString() ?? null,
      closedBy: st.closedBy ? (names.get(st.closedBy) ?? "") : null,
      notCounted,
      items,
      // У проведённой — итоги, сохранённые при проведении; у черновика — оценка по текущей средней себестоимости.
      ...(costs
        ? {
            shortageCost: (st.shortageCost ?? shortage).toFixed(2),
            surplusCost: (st.surplusCost ?? surplus).toFixed(2),
          }
        : {}),
    };
  });
}

// Подсчёт товара в черновике: запоминается количество и учётный остаток в эту минуту. Товар должен быть в охвате ревизии.
export async function countStocktakeItem(actor: CurrentUser, rawId: unknown, raw: unknown) {
  assertCan(actor, "stock.manage");
  const storeId = requireStore(actor);
  const id = stocktakeIdSchema.parse(rawId);
  const input = countItemSchema.parse(raw);
  return withTenant(actor.tenantId, async (tx) => {
    const st = await lockStocktake(tx, id, storeId);
    requireDraft(st.status);
    const product = await tx.product.findUnique({
      where: { id: input.productId },
      select: { id: true, categoryId: true, archivedAt: true, unit: { select: { allowsFraction: true } } },
    });
    if (!product || product.archivedAt) throw new AppError("NOT_FOUND", "Product not found");
    if (st.category_id && product.categoryId !== st.category_id) {
      throw new AppError("VALIDATION_ERROR", "Product is not in the stocktake category", { reason: "STOCKTAKE_SCOPE" });
    }
    if (!isQuantityAllowed(product.unit.allowsFraction, input.countedQty)) {
      throw new AppError("VALIDATION_ERROR", "Quantity is not allowed for the product unit");
    }
    const existing = await tx.stocktakeItem.count({ where: { stocktakeId: id } });
    const book = await bookQty(tx, storeId, product.id);
    const data = { bookQty: book, countedQty: new Prisma.Decimal(input.countedQty), countedBy: actor.id, countedAt: new Date() };
    const found = await tx.stocktakeItem.findUnique({ where: { stocktakeId_productId: { stocktakeId: id, productId: product.id } }, select: { id: true } });
    if (!found && existing >= MAX_LINES) throw new AppError("VALIDATION_ERROR", "Too many lines", { reason: "STOCKTAKE_LIMIT", max: MAX_LINES });
    const row = found
      ? await tx.stocktakeItem.update({ where: { id: found.id }, data })
      : await tx.stocktakeItem.create({ data: { tenantId: actor.tenantId, stocktakeId: id, productId: product.id, ...data } });
    return {
      productId: row.productId,
      bookQty: row.bookQty.toFixed(3),
      countedQty: row.countedQty.toFixed(3),
      diff: row.countedQty.minus(row.bookQty).toFixed(3),
      countedAt: row.countedAt.toISOString(),
    };
  });
}

// Убрать строку из черновика (посчитали не тот товар).
export async function removeStocktakeItem(actor: CurrentUser, rawId: unknown, rawProductId: unknown) {
  assertCan(actor, "stock.manage");
  const storeId = requireStore(actor);
  const id = stocktakeIdSchema.parse(rawId);
  const productId = productIdSchema.parse(rawProductId);
  return withTenant(actor.tenantId, async (tx) => {
    const st = await lockStocktake(tx, id, storeId);
    requireDraft(st.status);
    const { count } = await tx.stocktakeItem.deleteMany({ where: { stocktakeId: id, productId } });
    if (count === 0) throw new AppError("NOT_FOUND", "Line not found");
    return { stocktakeId: id, productId, removed: true };
  });
}

// Проведение: каждая разница — движение ADJUST по средней себестоимости; итоги недостачи и излишка сохраняются в ревизии.
// Журнал действий и уведомление «итог ревизии» владельцу и администратору (после транзакции).
export async function postStocktake(actor: CurrentUser, rawId: unknown) {
  assertCan(actor, "stock.stocktakePost");
  const storeId = requireStore(actor);
  const id = stocktakeIdSchema.parse(rawId);
  const pending: EventPayload[] = [];
  const result = await withTenant(actor.tenantId, async (tx) => {
    const st = await lockStocktake(tx, id, storeId);
    requireDraft(st.status);
    const items = await tx.stocktakeItem.findMany({ where: { stocktakeId: id }, orderBy: { productId: "asc" } });
    if (items.length === 0) throw new AppError("VALIDATION_ERROR", "Nothing counted", { reason: "STOCKTAKE_EMPTY" });

    let shortage = ZERO;
    let surplus = ZERO;
    let shortageLines = 0;
    let surplusLines = 0;
    const reduced = new Map<string, Prisma.Decimal>();
    for (const item of items) {
      // Блокировка товара: средняя себестоимость читается согласованно с приходами (как в createPurchase).
      const product = await lockProduct(tx, item.productId);
      const unitCost = product?.avg_cost ?? ZERO;
      const diff = item.countedQty.minus(item.bookQty);
      await tx.stocktakeItem.update({ where: { id: item.id }, data: { unitCost } });
      if (diff.isZero()) continue;
      await applyMovement(tx, {
        tenantId: actor.tenantId,
        storeId,
        productId: item.productId,
        type: "ADJUST",
        qty: diff,
        unitCost,
        refType: "stocktake",
        refId: id,
        createdBy: actor.id,
      });
      const cost = diff.abs().mul(unitCost).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
      if (diff.lt(ZERO)) {
        shortage = shortage.plus(cost);
        shortageLines += 1;
        reduced.set(item.productId, diff.negated());
      } else {
        surplus = surplus.plus(cost);
        surplusLines += 1;
      }
    }
    await tx.stocktake.update({
      where: { id },
      data: { status: "POSTED", closedBy: actor.id, closedAt: new Date(), shortageCost: shortage, surplusCost: surplus },
    });
    const category = st.category_id ? await tx.category.findUnique({ where: { id: st.category_id }, select: { name: true } }) : null;
    const summary = {
      number: st.number,
      lines: items.length,
      shortageLines,
      surplusLines,
      shortageCost: shortage.toFixed(2),
      surplusCost: surplus.toFixed(2),
    };
    await recordAudit(tx, actor, { action: "stocktake.post", entity: "stocktake", entityId: id, details: summary });
    pending.push({ event: "stocktake", ...summary, category: category?.name ?? null, by: actor.fullName });
    // Недостача могла увести товар к минимуму или в ноль — те же уведомления, что после продажи.
    pending.push(...(await detectLowStock(tx, storeId, reduced)));
    return summary;
  });
  for (const event of pending) await tryEnqueueEvent(actor.tenantId, storeId, event);
  return { id, status: "POSTED" as const, ...result };
}

// Отмена черновика: остатки не меняются, ревизия остаётся в списке со статусом «отменена».
export async function cancelStocktake(actor: CurrentUser, rawId: unknown) {
  assertCan(actor, "stock.stocktakePost");
  const storeId = requireStore(actor);
  const id = stocktakeIdSchema.parse(rawId);
  return withTenant(actor.tenantId, async (tx) => {
    const st = await lockStocktake(tx, id, storeId);
    requireDraft(st.status);
    await tx.stocktake.update({ where: { id }, data: { status: "CANCELLED", closedBy: actor.id, closedAt: new Date() } });
    await recordAudit(tx, actor, { action: "stocktake.cancel", entity: "stocktake", entityId: id, details: { number: st.number } });
    return { id, status: "CANCELLED" as const, number: st.number };
  });
}
