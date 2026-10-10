import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";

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

async function main() {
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

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
