import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ScannerCheck } from "@/components/scanner/scanner-check";
import { PageBody, PageHeader } from "@/components/ui/page";
import { scannerTranslate } from "@/lib/i18n/scanner-messages";
import { getLocale } from "@/lib/i18n/server";
import { can } from "@/lib/permissions";
import { getSessionUser } from "@/lib/session";

// Мастер проверки сканера штрихкодов (E2). Владелец и администратор (как весь раздел «Оборудование»); данных на сервере не использует.
export default async function ScannerPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!can(user, "printer.manage")) redirect("/app");
  const locale = await getLocale();

  return (
    <PageBody width="md">
      <Link href="/app/equipment" className="inline-flex w-fit items-center gap-1.5 text-sm font-medium text-pos-primary">
        <ArrowLeft className="size-4" aria-hidden />
        {scannerTranslate(locale, "back")}
      </Link>
      <PageHeader title={scannerTranslate(locale, "title")} />
      <ScannerCheck locale={locale} />
    </PageBody>
  );
}
