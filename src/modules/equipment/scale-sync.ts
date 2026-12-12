import { createHash, timingSafeEqual } from "node:crypto";
import { AppError } from "@/lib/errors";
import { withTenant } from "@/lib/tenant-context";
import { recordAudit } from "@/modules/audit/service";
import { loadScaleExport, type ScaleExport } from "./scale-export";

// Выгрузка весовых товаров для программы scripts/scale-sync по токену только на чтение (D104, шаг 3).
// Временный «ручной» токен (шаг 3): на сервере в окружении лежит только SHA-256 токена (SCALE_SYNC_TOKEN_SHA256), магазин
// (SCALE_SYNC_TENANT_ID) и пользователь для записи в журнал (SCALE_SYNC_USER_ID). Таблица токенов с отзывом — шаг 3b.
// Токен даёт доступ только к этому списку: других прав у него нет. shortcut: один токен на сервер, ограничения частоты нет.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHA256_HEX = /^[0-9a-f]{64}$/i;

export type ScaleSyncAuth = { tenantId: string; userId: string };

export function authorizeScaleSync(authorization: string | null, env: Record<string, string | undefined> = process.env): ScaleSyncAuth {
  const expected = env.SCALE_SYNC_TOKEN_SHA256 ?? "";
  const tenantId = env.SCALE_SYNC_TENANT_ID ?? "";
  const userId = env.SCALE_SYNC_USER_ID ?? "";
  if (!SHA256_HEX.test(expected) || !UUID_RE.test(tenantId) || !UUID_RE.test(userId)) {
    throw new AppError("FORBIDDEN", "Scale sync is not configured");
  }
  const token = /^Bearer (\S{32,200})$/.exec(authorization ?? "")?.[1];
  if (!token) throw new AppError("UNAUTHENTICATED", "Not authenticated");
  const actual = createHash("sha256").update(token).digest();
  if (!timingSafeEqual(actual, Buffer.from(expected, "hex"))) throw new AppError("UNAUTHENTICATED", "Not authenticated");
  return { tenantId, userId };
}

// Список весовых товаров и запись в журнал в одном вызове; записи журнала нет — списка нет.
export async function getScaleSyncExport(auth: ScaleSyncAuth): Promise<ScaleExport> {
  const result = await loadScaleExport(auth.tenantId);
  await withTenant(auth.tenantId, (tx) =>
    recordAudit(tx, { tenantId: auth.tenantId, id: auth.userId }, { action: "scale.sync", entity: "scale", details: { items: result.items.length } }),
  );
  return result;
}
