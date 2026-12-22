import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { PrinterPanel } from "@/components/printer/printer-panel";
import { ReceiptContactForm } from "@/components/printer/receipt-contact-form";
import { PageBody, PageHeader } from "@/components/ui/page";
import { printerTranslate } from "@/lib/i18n/printer-messages";
import { getLocale } from "@/lib/i18n/server";
import { can } from "@/lib/permissions";
import { getSessionUser } from "@/lib/session";
import { getReceiptContact } from "@/modules/equipment/receipt-contact";
import { getPrinterStatus } from "@/modules/printing/service";

// Мастер чекового принтера: выбор принтера, тестовая печать, ящик (E1). Только владелец и администратор (проверяется и на сервере).
export default async function PrinterPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!can(user, "printer.manage")) redirect("/app");
  const locale = await getLocale();

  return (
    <PageBody width="md">
      <Link href="/app/equipment" className="inline-flex w-fit items-center gap-1.5 text-sm font-medium text-pos-primary">
        <ArrowLeft className="size-4" aria-hidden />
        {printerTranslate(locale, "back")}
      </Link>
      <PageHeader title={printerTranslate(locale, "title")} />
      <PrinterPanel locale={locale} status={await getPrinterStatus(user)} />
      <ReceiptContactForm locale={locale} initialPhone={(await getReceiptContact(user)).phone} />
    </PageBody>
  );
}
