import { redirect } from "next/navigation";
import { KassaScreen } from "@/components/kassa/kassa-screen";
import type { MessageKey } from "@/lib/i18n/messages";
import { getT } from "@/lib/i18n/server";
import { can } from "@/lib/permissions";
import { hasFeature } from "@/lib/plans";
import { getSessionUser } from "@/lib/session";
import { getPosCatalog } from "@/modules/inventory/service";
import { resolveReceiptPhone } from "@/modules/equipment/receipt-contact";
import { getEffectivePrinter } from "@/modules/printing/settings";
import { getDebtAccess, getPriceOverrideAccess } from "@/modules/sales/refund-service";
import { listSales } from "@/modules/sales/service";
import { listBoosters } from "@/modules/loyalty/boosters";
import { getLoyaltySettings } from "@/modules/loyalty/service";
import { getCurrentShift, getRegisters } from "@/modules/shifts/service";
import { getPlanOf } from "@/modules/tenants/service";

// Экран кассы: смена, каталог с остатками магазина и чеки текущей смены.
export default async function KassaPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  // Кладовщику экран кассы и смены недоступны (проверка прав также выполняется в сервисах).
  if (!can(user, "shift.manage")) redirect("/app");
  const { t } = await getT();
  const [shift, registers] = await Promise.all([
    getCurrentShift(user),
    getRegisters(user),
  ]);
  const [catalog, sales] = await Promise.all([
    user.storeId
      ? getPosCatalog(user)
      : Promise.resolve({ products: [], categories: [], scaleProfile: null }),
    shift
      ? listSales(user, { shiftId: shift.id })
      : Promise.resolve({ items: [] }),
  ]);

  const customersEnabled = can(user, "customers.use") && hasFeature(await getPlanOf(user), "customers");
  const loyaltySettings = customersEnabled ? await getLoyaltySettings(user) : null;
  // Ускорители монет на сегодня: для каждого товара берётся самый выгодный множитель (в десятых).
  const boosters: Record<string, number> = {};
  if (customersEnabled) {
    for (const b of (await listBoosters(user)).items) {
      const tenths = Math.round(Number(b.multiplier) * 10);
      for (const p of b.products) boosters[p.id] = Math.max(boosters[p.id] ?? 0, tenths);
    }
  }

  return (
    <KassaScreen
      userId={user.id}
      userName={user.fullName}
      storeName={user.storeName ?? ""}
      roleLabel={t(`role.${user.role}` as MessageKey)}
      shift={shift}
      registers={registers}
      products={catalog.products}
      categories={catalog.categories}
      scaleProfile={catalog.scaleProfile}
      recentSales={sales.items}
      directPrint={(await getEffectivePrinter(user)).config.mode !== "off"}
      receiptPhone={await resolveReceiptPhone(user.tenantId, user.storeId)}
      customersEnabled={customersEnabled}
      loyaltySettings={loyaltySettings}
      boosters={boosters}
      canOverridePrice={await getPriceOverrideAccess(user)}
      canDebt={customersEnabled && (await getDebtAccess(user))}
    />
  );
}
