import { z } from "zod";
import { AppError } from "@/lib/errors";
import { assertCan } from "@/lib/permissions";
import { withTenant } from "@/lib/tenant-context";
import type { CurrentUser } from "@/modules/auth/service";
import { listWindowsPrinters, printerConfig, PrinterError, type PrinterConfig } from "./device";

// Настройки чекового принтера магазина (E1, D71). Хранятся в базе (device_settings) и важнее .env; нет строки — работает .env.
// Правила проверки те же, что для .env: настройки превращаются в такой же набор значений и идут через printerConfig().
const KIND = "RECEIPT_PRINTER";

export const printerSettingsSchema = z.object({
  mode: z.enum(["off", "windows", "network"]),
  name: z.string().trim().max(200).optional(),
  host: z.string().trim().max(253).optional(),
  port: z.coerce.number().int().min(1).max(65535).default(9100),
  codepage: z.coerce.number().refine((v) => v === 866 || v === 1251, "Codepage must be 866 or 1251").default(866),
  drawer: z.boolean().default(false),
});
export type PrinterSettings = z.infer<typeof printerSettingsSchema>;

// Сохранённые настройки в форме переменных окружения: так их проверяет и разбирает printerConfig().
function asEnv(s: PrinterSettings): Record<string, string> {
  return {
    PRINTER_MODE: s.mode,
    PRINTER_NAME: s.name ?? "",
    PRINTER_HOST: s.host ?? "",
    PRINTER_PORT: String(s.port),
    PRINTER_CODEPAGE: String(s.codepage),
    PRINTER_DRAWER: s.drawer ? "on" : "off",
  };
}

export type EffectivePrinter = { config: PrinterConfig; source: "db" | "env"; saved: PrinterSettings | null };

// Какой принтер работает у магазина: настройки из базы, а если их нет — из .env. Для кассы и печати (проверки прав здесь нет).
export async function resolvePrinter(tenantId: string, storeId: string | null, env: Record<string, string | undefined> = process.env): Promise<EffectivePrinter> {
  if (storeId) {
    const row = await withTenant(tenantId, (tx) => tx.deviceSetting.findUnique({ where: { storeId_kind: { storeId, kind: KIND } } }));
    const parsed = row ? printerSettingsSchema.safeParse(row.config) : null;
    if (parsed?.success) return { config: printerConfig(asEnv(parsed.data)), source: "db", saved: parsed.data };
  }
  return { config: printerConfig(env), source: "env", saved: null };
}

export async function getEffectivePrinter(actor: CurrentUser): Promise<EffectivePrinter> {
  return resolvePrinter(actor.tenantId, actor.storeId);
}

function requireStore(actor: CurrentUser): string {
  if (!actor.storeId) throw new AppError("VALIDATION_ERROR", "User has no store");
  return actor.storeId;
}

// Сохранить настройки принтера (владелец и администратор). Неверные значения отклоняются с понятной причиной.
export async function savePrinterSettings(actor: CurrentUser, raw: unknown): Promise<EffectivePrinter> {
  assertCan(actor, "printer.manage");
  const storeId = requireStore(actor);
  const input = printerSettingsSchema.parse(raw);
  const checked = printerConfig(asEnv(input));
  if (checked.problem) throw new AppError("VALIDATION_ERROR", "Printer settings are invalid", { reason: "PRINTER_SETTINGS", problem: checked.problem });
  await withTenant(actor.tenantId, (tx) =>
    tx.deviceSetting.upsert({
      where: { storeId_kind: { storeId, kind: KIND } },
      create: { tenantId: actor.tenantId, storeId, kind: KIND, config: input, updatedBy: actor.id },
      update: { config: input, updatedBy: actor.id },
    }),
  );
  return resolvePrinter(actor.tenantId, storeId);
}

// Сбросить настройки магазина: снова работает .env.
export async function resetPrinterSettings(actor: CurrentUser): Promise<EffectivePrinter> {
  assertCan(actor, "printer.manage");
  const storeId = requireStore(actor);
  await withTenant(actor.tenantId, (tx) => tx.deviceSetting.deleteMany({ where: { storeId, kind: KIND } }));
  return resolvePrinter(actor.tenantId, storeId);
}

// Принтеры, установленные в Windows на этом компьютере. Не Windows или ошибка PowerShell: supported false / пустой список с причиной.
export async function listInstalledPrinters(actor: CurrentUser, platform: string = process.platform): Promise<{ supported: boolean; items: string[]; error?: string }> {
  assertCan(actor, "printer.manage");
  if (platform !== "win32") return { supported: false, items: [] };
  try {
    return { supported: true, items: await listWindowsPrinters() };
  } catch (e) {
    if (e instanceof PrinterError) return { supported: true, items: [], error: e.message };
    throw e;
  }
}
