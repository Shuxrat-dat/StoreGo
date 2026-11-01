import { ArrowRight, Printer, Scale, ScanLine } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Badge, Card, PageBody, PageHeader } from "@/components/ui/page";
import { printerTranslate } from "@/lib/i18n/printer-messages";
import { getLocale } from "@/lib/i18n/server";
import { can } from "@/lib/permissions";
import { getSessionUser } from "@/lib/session";
import { getPrinterStatus } from "@/modules/printing/service";

// Раздел «Оборудование» (E1, D71): список устройств магазина и их состояние. Сейчас — чековый принтер; остальные устройства
// (сканер, принтер этикеток, весы) появятся здесь по мере готовности. Доступно на всех тарифах; владелец и администратор.
export default async function EquipmentPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!can(user, "printer.manage")) redirect("/app");
  const locale = await getLocale();
  const t = (key: Parameters<typeof printerTranslate>[1], vars?: Record<string, string | number>) => printerTranslate(locale, key, vars);
  const status = await getPrinterStatus(user);

  return (
    <PageBody width="md">
      <PageHeader title={t("hub.title")} description={t("hub.intro")} />
      <Link
        href="/app/equipment/printer"
        className="group flex items-center gap-4 rounded-2xl border border-pos-line bg-white p-4 shadow-pos-card transition hover:border-pos-primary/40"
      >
        <span className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-pos-primary-soft text-pos-primary">
          <Printer className="size-6" aria-hidden />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2 font-semibold">
            {t("title")}
            <Badge>{status.mode === "off" ? t("hub.printer.off") : t("hub.printer.on")}</Badge>
          </span>
          <span className="block text-sm text-pos-muted">{status.target ? `${t(`mode.${status.mode}`)} · ${status.target}` : t("hub.printer.hint")}</span>
        </span>
        <ArrowRight className="size-4 shrink-0 text-pos-muted transition group-hover:translate-x-0.5" aria-hidden />
      </Link>
      <Link
        href="/app/equipment/scanner"
        className="group flex items-center gap-4 rounded-2xl border border-pos-line bg-white p-4 shadow-pos-card transition hover:border-pos-primary/40"
      >
        <span className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-pos-primary-soft text-pos-primary">
          <ScanLine className="size-6" aria-hidden />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">{t("hub.scanner")}</span>
          <span className="block text-sm text-pos-muted">{t("hub.scanner.hint")}</span>
        </span>
        <ArrowRight className="size-4 shrink-0 text-pos-muted transition group-hover:translate-x-0.5" aria-hidden />
      </Link>
      <Link
        href="/app/equipment/scale"
        className="group flex items-center gap-4 rounded-2xl border border-pos-line bg-white p-4 shadow-pos-card transition hover:border-pos-primary/40"
      >
        <span className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-pos-primary-soft text-pos-primary">
          <Scale className="size-6" aria-hidden />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">{t("hub.scale")}</span>
          <span className="block text-sm text-pos-muted">{t("hub.scale.hint")}</span>
        </span>
        <ArrowRight className="size-4 shrink-0 text-pos-muted transition group-hover:translate-x-0.5" aria-hidden />
      </Link>
      <Card title={t("hub.soon")}>
        <ul className="flex list-disc flex-col gap-1 pl-5 text-sm text-pos-muted">
          <li>{t("hub.soon.labels")}</li>
        </ul>
      </Card>
    </PageBody>
  );
}
