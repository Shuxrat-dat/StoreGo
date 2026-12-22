import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { Prisma, PrismaClient } from "../src/generated/prisma/client";
import { DEMO_PRODUCTS, demoBarcode } from "./demo-products";

// Только dev: защита от случайного запуска в production.
if (
  process.env.NODE_ENV === "production" ||
  process.env.ALLOW_DEV_SEED !== "true"
) {
  console.error(
    "Seed запрещён: нужен ALLOW_DEV_SEED=true и NODE_ENV != production.",
  );
  process.exit(1);
}

// Seed идёт под владельцем схемы (MIGRATION_DATABASE_URL).
const prisma = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.MIGRATION_DATABASE_URL,
  }),
});

async function seedDevTenant() {
  const name = "Dev Tenant";
  const tenant =
    (await prisma.tenant.findFirst({ where: { name } })) ??
    (await prisma.tenant.create({ data: { name } }));
  const store =
    (await prisma.store.findFirst({ where: { tenantId: tenant.id } })) ??
    (await prisma.store.create({
      data: { tenantId: tenant.id, name: "Dev Store" },
    }));
  console.log(`Seed OK: tenant ${tenant.id}, store ${store.id}`);
}

// Демо-товары (T16) в магазин пользователя с логином DEV_SEED_OWNER_LOGIN
// (по умолчанию тестовый аккаунт kassa-demo@storego.test). Повторный запуск не создаёт дублей:
// товары, которые уже есть по названию, пропускаются. Остаток приходит одним приходом через журнал движений.
async function seedDemoProducts() {
  const login = process.env.DEV_SEED_OWNER_LOGIN ?? "kassa-demo@storego.test";
  const owner = await prisma.user.findUnique({ where: { login } });
  if (!owner?.storeId) {
    console.log(`Демо-товары пропущены: нет пользователя ${login} с магазином.`);
    return;
  }
  const tenantId = owner.tenantId;
  const storeId = owner.storeId;
  const units = await prisma.unit.findMany({ where: { tenantId } });
  const unitId = (code: string) => {
    const u = units.find((x) => x.code === code);
    if (!u) throw new Error(`Нет единицы ${code} у магазина`);
    return u.id;
  };

  await prisma.$transaction(async (tx) => {
    const existing = new Set(
      (await tx.product.findMany({ where: { tenantId }, select: { name: true } })).map((p) => p.name),
    );
    // Фото демо-товарам, которые уже есть (созданы раньше без фото): только если фото не задано вручную.
    let withImage = 0;
    for (const p of DEMO_PRODUCTS) {
      if (!p.image || !existing.has(p.name)) continue;
      const { count } = await tx.product.updateMany({
        where: { tenantId, name: p.name, imageUrl: null },
        data: { imageUrl: p.image },
      });
      withImage += count;
    }
    if (withImage > 0) console.log(`Демо-товары: добавлены фото к ${withImage} существующим товарам.`);

    const toCreate = DEMO_PRODUCTS.map((p, i) => ({ ...p, barcode: demoBarcode(i) })).filter(
      (p) => !existing.has(p.name),
    );
    if (toCreate.length === 0) {
      console.log("Демо-товары уже есть, новых не добавлено.");
      return;
    }

    const categoryIds = new Map<string, string>();
    for (const name of new Set(toCreate.map((p) => p.category))) {
      const c =
        (await tx.category.findFirst({ where: { tenantId, name } })) ??
        (await tx.category.create({ data: { tenantId, name } }));
      categoryIds.set(name, c.id);
    }

    const supplierName = "Demo yetkazib beruvchi";
    const supplier =
      (await tx.supplier.findFirst({ where: { tenantId, name: supplierName } })) ??
      (await tx.supplier.create({ data: { tenantId, name: supplierName } }));
    const last = await tx.purchase.aggregate({ where: { tenantId }, _max: { number: true } });
    const purchase = await tx.purchase.create({
      data: {
        tenantId,
        storeId,
        supplierId: supplier.id,
        number: (last._max.number ?? 0) + 1,
        date: new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`),
        createdBy: owner.id,
      },
    });

    for (const p of toCreate) {
      const product = await tx.product.create({
        data: {
          tenantId,
          name: p.name,
          categoryId: categoryIds.get(p.category)!,
          unitId: unitId(p.unit),
          isWeighed: p.unit === "kg",
          salePrice: p.salePrice,
          // Новый товар без остатка: средняя себестоимость = цена прихода.
          avgCost: p.unitCost,
          imageUrl: p.image ?? null,
        },
      });
      const taken = await tx.barcode.findFirst({ where: { tenantId, code: p.barcode } });
      if (!taken) await tx.barcode.create({ data: { tenantId, productId: product.id, code: p.barcode } });

      const qty = new Prisma.Decimal(p.qty);
      await tx.purchaseItem.create({
        data: { tenantId, purchaseId: purchase.id, productId: product.id, qty, unitCost: p.unitCost },
      });
      await tx.stockMovement.create({
        data: {
          tenantId,
          storeId,
          productId: product.id,
          type: "PURCHASE",
          qty,
          unitCost: p.unitCost,
          refType: "purchase",
          refId: purchase.id,
          createdBy: owner.id,
        },
      });
      await tx.stockBalance.upsert({
        where: { storeId_productId: { storeId, productId: product.id } },
        create: { tenantId, storeId, productId: product.id, qty },
        update: { qty: { increment: qty } },
      });
    }
    console.log(
      `Демо-товары: добавлено ${toCreate.length} в магазин пользователя ${login} (приход №${purchase.number}).`,
    );
  });
}

async function main() {
  await seedDevTenant();
  await seedDemoProducts();
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
