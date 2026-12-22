import Link from "next/link";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { CatalogRow } from "@/components/admin/catalog-row";
import { CatalogTools, type CatalogLabels } from "@/components/admin/catalog-tools";
import { AdminLogoutButton } from "@/components/admin/logout-button";
import { buttonVariants } from "@/components/ui/button";
import { getAdminSession } from "@/lib/admin-session";
import { AppError } from "@/lib/errors";
import type { AdminKey } from "@/lib/i18n/admin-messages";
import { getAdminT } from "@/lib/i18n/admin-server";
import { CATALOG_STATUSES, listCatalog } from "@/modules/platform/catalog";

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");

export default async function AdminCatalogPage({ searchParams }: PageProps<"/admin/catalog">) {
  const session = await getAdminSession();
  if (!session) redirect("/admin/login");
  const { t } = await getAdminT();

  const sp = await searchParams;
  const status = one(sp.status);
  const q = one(sp.q);

  let data: Awaited<ReturnType<typeof listCatalog>> | null = null;
  let next: "login" | "reset" | null = null;
  try {
    data = await listCatalog(session.token, { status, q, page: one(sp.page) });
  } catch (e) {
    if (e instanceof AppError && e.code === "UNAUTHENTICATED") next = "login";
    else if (e instanceof ZodError) next = "reset";
    else throw e;
  }
  if (next === "login") redirect("/admin/login");
  if (next === "reset" || !data) redirect("/admin/catalog");

  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
  const href = (page: number, nextStatus = status) =>
    `/admin/catalog?${new URLSearchParams({ ...(nextStatus ? { status: nextStatus } : {}), ...(q ? { q } : {}), ...(page > 1 ? { page: String(page) } : {}) })}`;
  const totalAll = CATALOG_STATUSES.reduce((sum, s) => sum + data.counts[s], 0);

  const labels: CatalogLabels = {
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
    fields: {
      barcode: t("catalog.field.barcode"),
      name: t("catalog.field.name"),
      category: t("catalog.field.category"),
      unit: t("catalog.field.unit"),
      status: t("catalog.field.status"),
    },
    units: { pcs: t("catalog.unit.pcs"), kg: t("catalog.unit.kg"), l: t("catalog.unit.l") },
    statuses: Object.fromEntries(CATALOG_STATUSES.map((s) => [s, t(`catalog.status.${s}` as AdminKey)])),
    addTitle: t("catalog.add.title"),
    addSubmit: t("catalog.add.submit"),
    added: t("catalog.added"),
    importTitle: t("catalog.import.title"),
    importHint: t("catalog.import.hint"),
    importTemplate: t("catalog.import.template"),
    importSubmit: t("catalog.import.submit"),
    importResult: t("catalog.import.result"),
    importRow: t("catalog.import.row"),
    importErrors: {
      barcode_invalid: t("catalog.importError.barcode_invalid"),
      name_invalid: t("catalog.importError.name_invalid"),
      category_invalid: t("catalog.importError.category_invalid"),
      unit_invalid: t("catalog.importError.unit_invalid"),
      duplicate_in_file: t("catalog.importError.duplicate_in_file"),
    },
    edit: t("catalog.edit"),
    cancel: t("catalog.cancel"),
    save: t("catalog.save"),
    saved: t("catalog.saved"),
    del: t("catalog.delete"),
    delConfirm: t("catalog.delete.confirm"),
    approve: t("catalog.approve"),
    reject: t("catalog.reject"),
    fromStore: t("catalog.source.STORE"),
    photoAdd: t("catalog.photo.add"),
    photoReplace: t("catalog.photo.replace"),
    photoRemove: t("catalog.photo.remove"),
    photoNone: t("catalog.photo.none"),
  };

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-5 px-4 py-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">{t("catalog.title")}</h1>
          <p className="text-sm text-neutral-500">{t("admin.signedInAs", { name: session.admin.fullName })}</p>
        </div>
        <AdminLogoutButton label={t("admin.logout")} />
      </div>

      <nav className="flex flex-wrap gap-2" aria-label={t("catalog.title")}>
        <Link href="/admin/leads" className={buttonVariants({ size: "lg", variant: "outline" })}>
          {t("catalog.nav.leads")}
        </Link>
        <Link href="/admin/catalog" className={buttonVariants({ size: "lg", variant: "default" })} aria-current="page">
          {t("catalog.nav.catalog")}
        </Link>
        <Link href="/admin/tenants" className={buttonVariants({ size: "lg", variant: "outline" })}>
          {t("tenants.nav")}
        </Link>
      </nav>

      <p className="text-sm text-neutral-500">{t("catalog.hint")}</p>

      <div className="flex flex-wrap gap-2">
        <Link href="/admin/catalog/quick" className={buttonVariants({ size: "lg", variant: "default" })}>
          {t("quick.nav")}
        </Link>
        <a href="/api/v1/admin/catalog/export" download className={buttonVariants({ size: "lg", variant: "outline" })}>
          {t("catalog.export")}
        </a>
      </div>

      <CatalogTools labels={labels} />

      <nav className="flex flex-wrap gap-2" aria-label={t("catalog.field.status")}>
        <Link href={href(1, "")} className={buttonVariants({ size: "lg", variant: status === "" ? "default" : "outline" })}>
          {t("leads.filter.all")} ({totalAll})
        </Link>
        {CATALOG_STATUSES.map((s) => (
          <Link key={s} href={href(1, s)} className={buttonVariants({ size: "lg", variant: status === s ? "default" : "outline" })}>
            {t(`catalog.status.${s}` as AdminKey)} ({data.counts[s]})
          </Link>
        ))}
      </nav>

      <form className="flex gap-2" action="/admin/catalog">
        {status && <input type="hidden" name="status" value={status} />}
        <input
          name="q"
          defaultValue={q}
          maxLength={100}
          placeholder={t("catalog.search.placeholder")}
          aria-label={t("catalog.search.placeholder")}
          className="h-12 min-w-0 flex-1 rounded-lg border border-input bg-background px-3 text-base"
        />
        <button type="submit" className={buttonVariants({ size: "lg", variant: "outline" })}>
          {t("leads.search.submit")}
        </button>
      </form>

      <p className="text-sm text-neutral-500">{t("catalog.total", { total: data.total })}</p>

      {data.items.length === 0 ? (
        <p className="rounded-lg border border-dashed p-8 text-center text-neutral-500">{t("catalog.empty")}</p>
      ) : (
        <ul className="flex flex-col gap-4">
          {data.items.map((item) => (
            <CatalogRow key={`${item.id}:${item.updatedAt}`} item={item} labels={labels} />
          ))}
        </ul>
      )}

      {pages > 1 && (
        <div className="flex items-center justify-between gap-3">
          {data.page > 1 ? (
            <Link href={href(data.page - 1)} className={buttonVariants({ size: "lg", variant: "outline" })}>
              {t("leads.prev")}
            </Link>
          ) : (
            <span />
          )}
          <span className="text-sm text-neutral-500">{t("leads.page", { page: data.page, pages })}</span>
          {data.page < pages ? (
            <Link href={href(data.page + 1)} className={buttonVariants({ size: "lg", variant: "outline" })}>
              {t("leads.next")}
            </Link>
          ) : (
            <span />
          )}
        </div>
      )}
    </main>
  );
}
