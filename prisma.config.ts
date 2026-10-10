import "dotenv/config";
import { defineConfig } from "prisma/config";

// Миграции и seed идут под владельцем схемы. Пустая строка — чтобы
// `prisma generate` (postinstall) не падал на чистом клоне без .env.
export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "tsx prisma/seed.ts",
  },
  datasource: {
    url: process.env.MIGRATION_DATABASE_URL ?? "",
  },
});
