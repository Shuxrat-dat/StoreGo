import Link from "next/link";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { TenantPlan, type TenantPlanLabels } from "@/components/admin/tenant-plan";
import { TenantSubscriptionManager } from "@/components/admin/tenant-subscription";
import { AdminLogoutButton } from "@/components/admin/logout-button";
import { buttonVariants } from "@/components/ui/button";
import { getAdminSession } from "@/lib/admin-session";
import { AppError } from "@/lib/errors";
import { getAdminT } from "@/lib/i18n/admin-server";
import { listTenants } from "@/modules/platform/tenants";

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");

export default async function AdminTenantsPage({ searchParams }: PageProps<"/admin/tenants">) {
  const session = await getAdminSession();
  if (!session) redirect("/admin/login");
  const { t, locale } = await getAdminT();

  const sp = await searchParams;
  const q = one(sp.q);

  let data: Awaited<ReturnType<typeof listTenants>> | null = null;
  let next: "login" | "reset" | null = null;
  try {
    data = await listTenants(session.token, { q, page: one(sp.page) });
  } catch (e) {
    if (e instanceof AppError && e.code === "UNAUTHENTICATED") next = "login";
    else if (e instanceof ZodError) next = "reset";
    else throw e;
  }
  if (next === "login") redirect("/admin/login");
  if (next === "reset" || !data) redirect("/admin/tenants");

  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
  const href = (page: number) => `/admin/tenants?${new URLSearchParams({ ...(q ? { q } : {}), ...(page > 1 ? { page: String(page) } : {}) })}`;
  const when = new Intl.DateTimeFormat(locale === "uz-Latn" ? "uz" : "ru-RU", { dateStyle: "short", timeZone: "Asia/Tashkent" });

  const labels: TenantPlanLabels = {
    save: t("tenants.save"),
    saved: t("tenants.saved"),
    confirmDowngrade: t("tenants.confirmDowngrade"),
    plans: { START: t("tenants.plan.START"), BUSINESS: t("tenants.plan.BUSINESS"), PRO: t("tenants.plan.PRO") },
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
    },
  };

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-5 px-4 py-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">{t("tenants.title")}</h1>
          <p className="text-sm text-neutral-500">{t("admin.signedInAs", { name: session.admin.fullName })}</p>
        </div>
        <AdminLogoutButton label={t("admin.logout")} />
      </div>

      <nav className="flex flex-wrap gap-2" aria-label={t("tenants.title")}>
        <Link href="/admin/leads" className={buttonVariants({ size: "lg", variant: "outline" })}>
          {t("catalog.nav.leads")}
        </Link>
        <Link href="/admin/catalog" className={buttonVariants({ size: "lg", variant: "outline" })}>
          {t("catalog.nav.catalog")}
        </Link>
        <Link href="/admin/tenants" className={buttonVariants({ size: "lg", variant: "default" })} aria-current="page">
          {t("tenants.nav")}
        </Link>
      </nav>

      <p className="text-sm text-neutral-500">{t("tenants.hint")}</p>

      <form className="flex gap-2" action="/admin/tenants">
        <input
          name="q"
          defaultValue={q}
          maxLength={100}
          placeholder={t("tenants.search.placeholder")}
          aria-label={t("tenants.search.placeholder")}
          className="h-12 min-w-0 flex-1 rounded-lg border border-input bg-background px-3 text-base"
        />
        <button type="submit" className={buttonVariants({ size: "lg", variant: "outline" })}>
          {t("leads.search.submit")}
        </button>
      </form>

      <p className="text-sm text-neutral-500">{t("tenants.total", { total: data.total })}</p>

      {data.items.length === 0 ? (
        <p className="rounded-lg border border-dashed p-8 text-center text-neutral-500">{t("tenants.empty")}</p>
      ) : (
        <ul className="flex flex-col gap-4">
          {data.items.map((tenant) => (
            <li key={`${tenant.id}:${tenant.plan}`} className="flex flex-col gap-3 rounded-xl border p-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="flex min-w-0 flex-col gap-1">
                  <span className="break-words text-lg font-semibold">{tenant.name}</span>
                  {tenant.storeName && <span className="text-sm text-neutral-500">{tenant.storeName}</span>}
                  <span className="text-sm">
                    {t("tenants.owner")}: {tenant.ownerLogin ? `${tenant.ownerName ?? ""} · ${tenant.ownerLogin}` : t("tenants.noOwner")}
                  </span>
                  <span className="text-sm text-neutral-500">{t("tenants.usage", { staff: tenant.staffCount, registers: tenant.registerCount })}</span>
                  <span className="text-xs text-neutral-500">{t("tenants.created", { date: when.format(new Date(tenant.createdAt)) })}</span>
                </div>
                <TenantPlan id={tenant.id} plan={tenant.plan} labels={labels} />
              </div>
              <TenantSubscriptionManager
                id={tenant.id}
                plan={tenant.plan}
                status={tenant.subscriptionStatus}
                periodEnd={tenant.subscriptionEnd}
                daysLeft={tenant.daysLeft}
                isBlocked={tenant.isBlocked}
              />
            </li>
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
