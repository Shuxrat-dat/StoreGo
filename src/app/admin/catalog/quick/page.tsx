import Link from "next/link";
import { redirect } from "next/navigation";
import { AdminLogoutButton } from "@/components/admin/logout-button";
import { QuickEntry, type QuickLabels } from "@/components/admin/quick-entry";
import { buttonVariants } from "@/components/ui/button";
import { getAdminSession } from "@/lib/admin-session";
import { AppError } from "@/lib/errors";
import type { AdminKey } from "@/lib/i18n/admin-messages";
import { getAdminT } from "@/lib/i18n/admin-server";
import { CATALOG_STATUSES, listCatalogCategories } from "@/modules/platform/catalog";

// Быстрый ввод в общий справочник (B1c): для обхода магазинов, работает на телефоне, планшете и компьютере со сканером.
export default async function AdminCatalogQuickPage() {
  const session = await getAdminSession();
  if (!session) redirect("/admin/login");
  const { t } = await getAdminT();

  let categories: string[] = [];
  let unauthenticated = false;
  try {
    categories = (await listCatalogCategories(session.token)).items.map((c) => c.category);
  } catch (e) {
    if (e instanceof AppError && e.code === "UNAUTHENTICATED") unauthenticated = true;
    else throw e;
  }
  if (unauthenticated) redirect("/admin/login");

  const labels: QuickLabels = {
    errors: {
      invalid: t("admin.error.invalid"),
      locked: t("admin.error.locked"),
      network: t("admin.error.network"),
      generic: t("admin.error.generic"),
      origin: t("admin.error.origin"),
      conflict: t("admin.error.conflict"),
      phoneOpen: t("admin.error.phoneOpen"),
      notFound: t("admin.error.notFound"),
      unauth: t("admin.error.unauth"),
      barcodeTaken: t("catalog.err.barcodeTaken"),
      badInput: t("catalog.err.badInput"),
      tooBig: t("catalog.err.tooBig"),
    },
    statuses: Object.fromEntries(CATALOG_STATUSES.map((s) => [s, t(`catalog.status.${s}` as AdminKey)])),
    units: { pcs: t("catalog.unit.pcs"), kg: t("catalog.unit.kg"), l: t("catalog.unit.l") },
    barcode: t("quick.barcode"),
    barcodePlaceholder: t("quick.barcode.placeholder"),
    find: t("quick.find"),
    camera: t("quick.camera"),
    cameraStop: t("quick.camera.stop"),
    cameraHint: t("quick.camera.hint"),
    cameraError: t("quick.camera.error"),
    name: t("catalog.field.name"),
    category: t("catalog.field.category"),
    unit: t("catalog.field.unit"),
    photo: t("quick.photo"),
    photoHint: t("quick.photo.hint"),
    save: t("quick.save"),
    next: t("quick.next"),
    edit: t("catalog.edit"),
    cancel: t("catalog.cancel"),
    foundTitle: t("quick.found"),
    newTitle: t("quick.new"),
    warnCheckDigit: t("quick.warn.checkDigit"),
    errorBarcode: t("quick.error.barcode"),
    errorName: t("quick.error.name"),
    saved: t("quick.saved"),
    updated: t("quick.updated"),
    photoFailed: t("quick.photo.failed"),
    today: t("quick.today"),
    recent: t("quick.recent"),
    del: t("catalog.delete"),
    delConfirm: t("quick.delete.confirm"),
    deleted: t("quick.deleted"),
  };

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-5 px-4 py-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">{t("quick.title")}</h1>
          <p className="text-sm text-neutral-500">{t("admin.signedInAs", { name: session.admin.fullName })}</p>
        </div>
        <AdminLogoutButton label={t("admin.logout")} />
      </div>

      <nav className="flex flex-wrap gap-2" aria-label={t("quick.title")}>
        <Link href="/admin/catalog" className={buttonVariants({ size: "lg", variant: "outline" })}>
          {t("quick.back")}
        </Link>
      </nav>

      <p className="text-sm text-neutral-500">{t("quick.hint")}</p>

      <QuickEntry labels={labels} initialCategories={categories} />
    </main>
  );
}
