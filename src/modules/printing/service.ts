import { z } from "zod";
import { AppError } from "@/lib/errors";
import { LOCALES, type Locale } from "@/lib/i18n/config";
import { translate, unitLabel } from "@/lib/i18n/messages";
import { assertCan } from "@/lib/permissions";
import { withTenant } from "@/lib/tenant-context";
import type { CurrentUser } from "@/modules/auth/service";
import { recordAuditSafe } from "@/modules/audit/service";
import { debtBalanceOf } from "@/modules/customers/debt-service";
import { resolveReceiptPhone } from "@/modules/equipment/receipt-contact";
import { loyaltyOfSale } from "@/modules/loyalty/service";
import { getSale } from "@/modules/sales/service";
import { PrinterError, sendRaw, type PrinterConfig } from "./device";
import { buildReceiptBytes, buildTestBytes, drawerBytes, type ReceiptLabels } from "./escpos";
import { getEffectivePrinter } from "./settings";

// Прямая печать чека на термопринтер (ESC/POS) и открытие денежного ящика. По умолчанию выключена (PRINTER_MODE=off):
// касса печатает через браузер. Чек берётся из базы тем же способом, что и в API чеков (магазин и права проверяются там).

const widthSchema = z.enum(["58", "80"]).default("80");
const localeSchema = z.enum(LOCALES as unknown as [Locale, ...Locale[]]).default("ru");

export const printSaleSchema = z
  .object({
    width: widthSchema,
    locale: localeSchema,
    // Копия чека (повторная печать): метка «КОПИЯ ЧЕКА», без «Принято» и «Сдача», ящик не открывается.
    copy: z.boolean().default(false),
    // Сдача в целых сумах, известна кассе только в момент продажи.
    change: z.string().regex(/^\d{1,12}$/).optional(),
  })
  .strict();

export const printTestSchema = z.object({ width: widthSchema, locale: localeSchema }).strict();

function labels(locale: Locale, number?: number): ReceiptLabels {
  const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) => translate(locale, key, vars);
  return {
    copy: t("pos.receipt.copy"),
    title: t("pos.receipt.title", { number: number ?? 0 }),
    total: t("pos.total"),
    cash: t("pos.pay.cash"),
    card: t("pos.pay.card"),
    coins: t("pos.pay.coins"),
    debt: t("pos.pay.debt"),
    customer: t("pos.receipt.customer"),
    earned: t("pos.receipt.earned"),
    welcome: t("pos.receipt.welcome"),
    coinsBalance: t("pos.receipt.coinsBalance"),
    debtBalance: t("pos.receipt.debtBalance"),
    received: t("pos.received"),
    change: t("pos.change"),
    thanks: t("pos.receipt.thanks"),
    contact: t("pos.receipt.contact"),
    currency: t("pos.currency"),
  };
}

// Принтер магазина: настройки из раздела «Оборудование», а если их нет — из .env (E1).
async function activeConfig(actor: CurrentUser): Promise<PrinterConfig> {
  const { config } = await getEffectivePrinter(actor);
  if (config.mode === "off") throw new AppError("CONFLICT", "Direct printing is off", { reason: "PRINTER_OFF", ...(config.problem ? { problem: config.problem } : {}) });
  return config;
}

// Ошибка отправки: клиент получает тип сбоя и короткое пояснение (без путей и секретов).
async function deliver(config: PrinterConfig, bytes: Uint8Array) {
  try {
    await sendRaw(config, bytes);
  } catch (e) {
    if (e instanceof PrinterError) throw new AppError("CONFLICT", "Printer is not available", { reason: "PRINTER_FAILED", kind: e.kind, detail: e.message });
    throw e;
  }
}

// Состояние для страницы «Принтер»: режим и цель без паролей (их в настройках принтера нет).
// source — откуда настройки (db — из раздела «Оборудование», env — из .env), saved — сохранённые настройки для формы.
export async function getPrinterStatus(actor: CurrentUser) {
  assertCan(actor, "printer.manage");
  const { config: c, source, saved } = await getEffectivePrinter(actor);
  return {
    source,
    saved,
    mode: c.mode,
    target: c.mode === "windows" ? (c.name ?? null) : c.mode === "network" ? `${c.host}:${c.port}` : null,
    codepage: c.codepage,
    drawer: c.drawer,
    problem: c.problem ?? null,
  };
}

export async function printSale(actor: CurrentUser, saleId: string, raw: unknown) {
  assertCan(actor, "sales.create");
  const input = printSaleSchema.parse(raw ?? {});
  const config = await activeConfig(actor);
  const sale = await getSale(actor, saleId);
  const hasCash = sale.payments.some((p) => p.method === "CASH");
  // Монеты клиента печатаются на чеке (и на копии: баланс — текущий).
  const loyalty = sale.customer ? await withTenant(actor.tenantId, (tx) => loyaltyOfSale(tx, sale.id, sale.customer!.id)) : null;
  // Чек в долг (H1): печатается текущий долг клиента (на копии — на момент печати).
  const debt =
    sale.customer && sale.payments.some((p) => p.method === "DEBT")
      ? { balance: (await withTenant(actor.tenantId, (tx) => debtBalanceOf(tx, sale.customer!.id))).toFixed(2) }
      : null;
  const bytes = buildReceiptBytes({ ...sale, loyalty, debt }, {
    width: input.width,
    codepage: config.codepage,
    labels: labels(input.locale, sale.number),
    storeName: actor.storeName ?? "",
    unitLabel: (code) => unitLabel(input.locale, code),
    copy: input.copy,
    change: input.change,
    openDrawer: config.drawer && hasCash && !input.copy,
    contactPhone: await resolveReceiptPhone(actor.tenantId, actor.storeId),
  });
  await deliver(config, bytes);
  // Копия чека журналируется (D53): кто и какой чек напечатал повторно.
  if (input.copy) await recordAuditSafe(actor, { action: "receipt.copy", entity: "sale", entityId: sale.id, details: { number: sale.number } });
  return { ok: true, drawerOpened: config.drawer && hasCash && !input.copy };
}

export async function printTestPage(actor: CurrentUser, raw: unknown) {
  assertCan(actor, "printer.manage");
  const input = printTestSchema.parse(raw ?? {});
  const config = await activeConfig(actor);
  await deliver(
    config,
    buildTestBytes({
      width: input.width,
      codepage: config.codepage,
      title: "StoreGo: TEST",
      sample: "Тест печати: АБВГДЕЁЖЗИЙКЛМНОПРСТУВХЦЧШЩЪЫЬЭЮЯ абвгдеёжзийклмнопрстуфхцчшщъыьэюя № Oʻzbekcha: oʻ gʻ shahar",
    }),
  );
  return { ok: true };
}

export async function openCashDrawer(actor: CurrentUser) {
  assertCan(actor, "printer.manage");
  await deliver(await activeConfig(actor), drawerBytes());
  return { ok: true };
}
