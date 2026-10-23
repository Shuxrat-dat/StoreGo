import { redirect } from "next/navigation";
import { PrinterPanel } from "@/components/printer/printer-panel";
import { PageBody, PageHeader } from "@/components/ui/page";
import { printerTranslate } from "@/lib/i18n/printer-messages";
import { getLocale } from "@/lib/i18n/server";
import { can } from "@/lib/permissions";
import { getSessionUser } from "@/lib/session";
import { getPrinterStatus } from "@/modules/printing/service";

// Принтер чеков: состояние, тестовая печать, открытие ящика. Только владелец и администратор (проверяется и на сервере).
export default async function PrinterPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!can(user, "printer.manage")) redirect("/app");
  const locale = await getLocale();

  return (
    <PageBody width="md">
      <PageHeader title={printerTranslate(locale, "title")} />
      <PrinterPanel locale={locale} status={getPrinterStatus(user)} />
    </PageBody>
  );
}
