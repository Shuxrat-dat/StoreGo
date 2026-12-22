import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

// Приложение и база живы. Без секретов и данных магазина: для скрипта запуска и мониторинга.
export async function GET() {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return Response.json({ status: "ok" });
  } catch {
    return Response.json({ status: "unavailable" }, { status: 503 });
  }
}
