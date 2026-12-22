import Link from "next/link";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { LeadActions } from "@/components/admin/lead-actions";
import { AdminLogoutButton } from "@/components/admin/logout-button";
import { buttonVariants } from "@/components/ui/button";
import { getAdminSession } from "@/lib/admin-session";
import { AppError } from "@/lib/errors";
import type { AdminKey } from "@/lib/i18n/admin-messages";
import { getAdminT } from "@/lib/i18n/admin-server";
import { LEAD_STATUSES } from "@/modules/platform/schema";
import { listLeads } from "@/modules/platform/service";

const STATUS_STYLE: Record<string, string> = {
  NEW: "bg-blue-100 text-blue-800",
  IN_PROGRESS: "bg-amber-100 text-amber-800",
  CONNECTED: "bg-green-100 text-green-800",
  REJECTED: "bg-neutral-200 text-neutral-700",
};

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");

// +998901234567 -> +998 90 123 45 67
function formatPhone(phone: string) {
  const m = /^\+998(\d{2})(\d{3})(\d{2})(\d{2})$/.exec(phone);
  return m ? `+998 ${m[1]} ${m[2]} ${m[3]} ${m[4]}` : phone;
}

export default async function AdminLeadsPage({ searchParams }: PageProps<"/admin/leads">) {
  const session = await getAdminSession();
  if (!session) redirect("/admin/login");
  const { t, locale } = await getAdminT();

  const sp = await searchParams;
  const status = one(sp.status);
  const q = one(sp.q);

  let data: Awaited<ReturnType<typeof listLeads>> | null = null;
  let next: "login" | "reset" | null = null;
  try {
    data = await listLeads(session.token, { status, q, page: one(sp.page) });
  } catch (e) {
    if (e instanceof AppError && e.code === "UNAUTHENTICATED") next = "login";
    else if (e instanceof ZodError) next = "reset";
    else throw e;
  }
  if (next === "login") redirect("/admin/login");
  if (next === "reset" || !data) redirect("/admin/leads");

  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
  const href = (page: number, nextStatus = status) =>
    `/admin/leads?${new URLSearchParams({ ...(nextStatus ? { status: nextStatus } : {}), ...(q ? { q } : {}), ...(page > 1 ? { page: String(page) } : {}) })}`;
  const when = new Intl.DateTimeFormat(locale === "uz-Latn" ? "uz" : "ru-RU", { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Tashkent" });
  const totalAll = LEAD_STATUSES.reduce((sum, s) => sum + data.counts[s], 0);

  const actionLabels = {
    take: t("leads.action.take"),
    back: t("leads.action.back"),
    reject: t("leads.action.reject"),
    reopen: t("leads.action.reopen"),
    note: t("leads.note.label"),
    saveNote: t("leads.note.save"),
    saved: t("leads.note.saved"),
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
          <h1 className="text-2xl font-semibold">{t("admin.title")}</h1>
          <p className="text-sm text-neutral-500">{t("admin.signedInAs", { name: session.admin.fullName })}</p>
        </div>
        <AdminLogoutButton label={t("admin.logout")} />
      </div>

      <nav className="flex flex-wrap gap-2" aria-label={t("catalog.title")}>
        <Link href="/admin/leads" className={buttonVariants({ size: "lg", variant: "default" })} aria-current="page">
          {t("catalog.nav.leads")}
        </Link>
        <Link href="/admin/catalog" className={buttonVariants({ size: "lg", variant: "outline" })}>
          {t("catalog.nav.catalog")}
        </Link>
        <Link href="/admin/tenants" className={buttonVariants({ size: "lg", variant: "outline" })}>
          {t("tenants.nav")}
        </Link>
      </nav>

      <nav className="flex flex-wrap gap-2" aria-label={t("admin.title")}>
        <Link href={href(1, "")} className={buttonVariants({ size: "lg", variant: status === "" ? "default" : "outline" })}>
          {t("leads.filter.all")} ({totalAll})
        </Link>
        {LEAD_STATUSES.map((s) => (
          <Link key={s} href={href(1, s)} className={buttonVariants({ size: "lg", variant: status === s ? "default" : "outline" })}>
            {t(`leads.status.${s}` as AdminKey)} ({data.counts[s]})
          </Link>
        ))}
      </nav>

      <form className="flex gap-2" action="/admin/leads">
        {status && <input type="hidden" name="status" value={status} />}
        <input
          name="q"
          defaultValue={q}
          maxLength={100}
          placeholder={t("leads.search.placeholder")}
          aria-label={t("leads.search.placeholder")}
          className="h-12 min-w-0 flex-1 rounded-lg border border-input bg-background px-3 text-base"
        />
        <button type="submit" className={buttonVariants({ size: "lg", variant: "outline" })}>
          {t("leads.search.submit")}
        </button>
      </form>

      <p className="text-sm text-neutral-500">{t("leads.total", { total: data.total })}</p>

      {data.items.length === 0 ? (
        <p className="rounded-lg border border-dashed p-8 text-center text-neutral-500">{t("leads.empty")}</p>
      ) : (
        <ul className="flex flex-col gap-4">
          {data.items.map((lead) => (
            <li key={lead.id} className="flex flex-col gap-4 rounded-xl border p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex flex-col gap-1">
                  <span className="text-lg font-semibold">{lead.name}</span>
                  <a href={`tel:${lead.phone}`} className="text-base underline underline-offset-4">
                    {formatPhone(lead.phone)}
                  </a>
                  <span className="text-sm text-neutral-500">
                    {lead.storeName} · {lead.city}
                  </span>
                </div>
                <div className="flex flex-col items-end gap-1 text-right">
                  <span className={`rounded-full px-3 py-1 text-sm font-medium ${STATUS_STYLE[lead.status] ?? ""}`}>
                    {t(`leads.status.${lead.status}` as AdminKey)}
                  </span>
                  <span className="text-sm text-neutral-500">{when.format(new Date(lead.createdAt))}</span>
                  {lead.handledAt && <span className="text-xs text-neutral-500">{t("leads.handledAt", { date: when.format(new Date(lead.handledAt)) })}</span>}
                </div>
              </div>

              <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-3">
                <div>
                  <dt className="text-neutral-500">{t("leads.col.request")}</dt>
                  <dd>{t(`leads.intent.${lead.intent}` as AdminKey)}</dd>
                </div>
                <div>
                  <dt className="text-neutral-500">{t("leads.col.store")}</dt>
                  <dd>{t(`leads.range.${lead.productsRange}` as AdminKey)}</dd>
                </div>
                <div>
                  <dt className="text-neutral-500">{t("leads.plan")}</dt>
                  <dd>{lead.plan ? lead.plan.toUpperCase() : "—"}</dd>
                </div>
                {lead.comment && (
                  <div className="sm:col-span-3">
                    <dt className="text-neutral-500">{t("leads.clientComment")}</dt>
                    <dd className="whitespace-pre-wrap">{lead.comment}</dd>
                  </div>
                )}
              </dl>

              <LeadActions id={lead.id} status={lead.status} adminNote={lead.adminNote} labels={actionLabels} />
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

      <p className="text-sm text-neutral-500">{t("leads.connectLater")}</p>
    </main>
  );
}
