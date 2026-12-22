import { z } from "zod";
import { AppError } from "@/lib/errors";
import { assertCan } from "@/lib/permissions";
import { withTenant } from "@/lib/tenant-context";
import { parseWeighted, toScaledInt, weightedProfileSchema, type WeightedProfile } from "@/lib/weighted-barcode";
import type { CurrentUser } from "@/modules/auth/service";

// Профиль весовой этикетки магазина (T23, E3): как расшифровывать код с весов (префикс, номер товара, вес или сумма).
// Хранится в device_settings (вид SCALE_LABEL). Нет строки — весовые этикетки не распознаются, вес вводится вручную.
const KIND = "SCALE_LABEL";

// Образцы этикеток, по которым профиль проверен: сервер сам разбирает каждый и сверяет значение, поэтому
// профиль, не подходящий к образцам, не сохраняется (в том числе при подделанном запросе).
const saveSchema = z.object({
  profile: weightedProfileSchema,
  samples: z.array(z.object({ code: z.string().trim().min(8).max(14), value: z.string().trim().min(1).max(20) })).min(2).max(10),
});

// Профиль магазина для кассы (проверки прав здесь нет: касса читает его при сканировании). Неверная запись в базе игнорируется.
export async function resolveScaleProfile(tenantId: string, storeId: string | null): Promise<WeightedProfile | null> {
  if (!storeId) return null;
  const row = await withTenant(tenantId, (tx) => tx.deviceSetting.findUnique({ where: { storeId_kind: { storeId, kind: KIND } } }));
  const parsed = row ? weightedProfileSchema.safeParse(row.config) : null;
  return parsed?.success ? parsed.data : null;
}

function requireStore(actor: CurrentUser): string {
  if (!actor.storeId) throw new AppError("VALIDATION_ERROR", "User has no store");
  return actor.storeId;
}

export async function getScaleProfile(actor: CurrentUser): Promise<{ profile: WeightedProfile | null }> {
  assertCan(actor, "printer.manage");
  return { profile: await resolveScaleProfile(actor.tenantId, requireStore(actor)) };
}

export async function saveScaleProfile(actor: CurrentUser, raw: unknown): Promise<{ profile: WeightedProfile }> {
  assertCan(actor, "printer.manage");
  const storeId = requireStore(actor);
  const { profile, samples } = saveSchema.parse(raw);
  const decimals = profile.valueKind === "weight" ? 3 : 2;
  for (const sample of samples) {
    const parsed = parseWeighted(sample.code, profile);
    if (!parsed || toScaledInt(parsed.value, decimals) !== toScaledInt(sample.value, decimals)) {
      throw new AppError("VALIDATION_ERROR", "Profile does not match the sample", { reason: "SCALE_SAMPLE_MISMATCH", code: sample.code });
    }
  }
  await withTenant(actor.tenantId, (tx) =>
    tx.deviceSetting.upsert({
      where: { storeId_kind: { storeId, kind: KIND } },
      create: { tenantId: actor.tenantId, storeId, kind: KIND, config: profile, updatedBy: actor.id },
      update: { config: profile, updatedBy: actor.id },
    }),
  );
  return { profile };
}

export async function deleteScaleProfile(actor: CurrentUser): Promise<{ profile: null }> {
  assertCan(actor, "printer.manage");
  const storeId = requireStore(actor);
  await withTenant(actor.tenantId, (tx) => tx.deviceSetting.deleteMany({ where: { storeId, kind: KIND } }));
  return { profile: null };
}
