import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type TenantTx = Prisma.TransactionClient;

// Все запросы к данным магазина выполняются только внутри withTenant.
// app.tenant_id ставится на время транзакции (set_config(..., true) = SET LOCAL),
// по нему работают RLS-политики. После commit/rollback контекст сбрасывается.
export async function withTenant<T>(
  tenantId: string,
  fn: (tx: TenantTx) => Promise<T>,
  options?: { timeout?: number },
): Promise<T> {
  if (!UUID_RE.test(tenantId)) throw new Error("withTenant: invalid tenantId");
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`;
    return fn(tx);
  }, options);
}
