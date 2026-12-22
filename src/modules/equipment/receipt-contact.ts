import { z } from "zod";
import { AppError } from "@/lib/errors";
import { assertCan } from "@/lib/permissions";
import { withTenant } from "@/lib/tenant-context";
import type { CurrentUser } from "@/modules/auth/service";

// Телефон магазина на чеке («Murojat uchun: +998 …»), решение владельца 29.11.2026.
// Хранится в device_settings (вид RECEIPT_CONTACT). Нет строки — на чеке нет строки с телефоном.
const KIND = "RECEIPT_CONTACT";

// Только цифры, пробелы, «+», «-» и скобки; пустая строка — убрать телефон с чека.
export const receiptPhoneSchema = z
  .string()
  .trim()
  .max(40)
  .regex(/^[0-9+\-() ]*$/, "Phone may contain digits, spaces, + - ( )");

const configSchema = z.object({ phone: receiptPhoneSchema.min(1) });
const saveSchema = z.object({ phone: receiptPhoneSchema });

// Телефон для чека (касса и печать читают его без проверки прав). Неверная запись в базе игнорируется.
export async function resolveReceiptPhone(tenantId: string, storeId: string | null): Promise<string | null> {
  if (!storeId) return null;
  const row = await withTenant(tenantId, (tx) => tx.deviceSetting.findUnique({ where: { storeId_kind: { storeId, kind: KIND } } }));
  const parsed = row ? configSchema.safeParse(row.config) : null;
  return parsed?.success ? parsed.data.phone : null;
}

function requireStore(actor: CurrentUser): string {
  if (!actor.storeId) throw new AppError("VALIDATION_ERROR", "User has no store");
  return actor.storeId;
}

export async function getReceiptContact(actor: CurrentUser): Promise<{ phone: string | null }> {
  assertCan(actor, "printer.manage");
  return { phone: await resolveReceiptPhone(actor.tenantId, requireStore(actor)) };
}

export async function saveReceiptContact(actor: CurrentUser, raw: unknown): Promise<{ phone: string | null }> {
  assertCan(actor, "printer.manage");
  const storeId = requireStore(actor);
  const { phone } = saveSchema.parse(raw);
  await withTenant(actor.tenantId, async (tx) => {
    if (!phone) {
      await tx.deviceSetting.deleteMany({ where: { storeId, kind: KIND } });
      return;
    }
    await tx.deviceSetting.upsert({
      where: { storeId_kind: { storeId, kind: KIND } },
      create: { tenantId: actor.tenantId, storeId, kind: KIND, config: { phone }, updatedBy: actor.id },
      update: { config: { phone }, updatedBy: actor.id },
    });
  });
  return { phone: phone || null };
}
