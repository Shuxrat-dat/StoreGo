import { ScrollText } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { formatTashkent } from "@/components/receipts/refund-math";
import { buttonVariants } from "@/components/ui/button";
import { Badge, Card, EmptyState, PageBody, PageHeader } from "@/components/ui/page";
import { auditMessages, type AuditKey } from "@/lib/i18n/audit-messages";
import { getAuditT } from "@/lib/i18n/audit-server";
import { can } from "@/lib/permissions";
import { getSessionUser } from "@/lib/session";
import { AUDIT_ACTIONS } from "@/modules/audit/schema";
import { listAudit } from "@/modules/audit/service";
import { listStaff } from "@/modules/staff/service";

const fieldCls = "h-11 w-full rounded-xl border border-pos-line bg-white px-3 text-base outline-none focus-visible:border-pos-primary";
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");

// Журнал действий: кто и что делал. Владелец и администратор; кассир и кладовщик на страницу не попадают (audit.view).
export default async function AuditPage({ searchParams }: PageProps<"/app/audit">) {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!can(user, "audit.view")) redirect("/app");
  const { t, locale } = await getAuditT();
  const sp = await searchParams;
  const filters = { userId: one(sp.userId), action: one(sp.action), from: one(sp.from), to: one(sp.to) };
  const query = Object.fromEntries(Object.entries({ ...filters, before: one(sp.before) }).filter(([, v]) => v !== ""));

  const staff = await listStaff(user).then((r) => r.items, () => []);
  const result = await listAudit(user, query).catch(() => null);

  const line = (action: string, details: unknown): string => {
    const key = `line.${action}` as AuditKey;
    if (!(key in auditMessages[locale])) return t("line.unknown");
    const vars = Object.fromEntries(
      Object.entries((details ?? {}) as Record<string, unknown>).map(([k, v]) => [k, v === null || v === undefined ? "" : String(v)]),
    );
    return t(key, vars);
  };
  const actionLabel = (action: string) => (`action.${action}` in auditMessages[locale] ? t(`action.${action}` as AuditKey) : action);
  const next = result?.nextBefore ? `/app/audit?${new URLSearchParams({ ...Object.fromEntries(Object.entries(filters).filter(([, v]) => v !== "")), before: result.nextBefore })}` : null;
  const filtered = Object.values(filters).some((v) => v !== "");

  return (
    <PageBody width="md">
      <PageHeader title={t("title")} description={t("intro")} />
      <form action="/app/audit" className="grid gap-3 rounded-2xl border border-pos-line bg-white p-4 shadow-pos-card sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-sm font-medium">
          {t("filter.user")}
          <select name="userId" defaultValue={filters.userId} className={fieldCls}>
            <option value="">{t("filter.userAll")}</option>
            {staff.map((s) => (
              <option key={s.id} value={s.id}>
                {s.fullName} · {t(`role.${s.role}`)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          {t("filter.action")}
          <select name="action" defaultValue={filters.action} className={fieldCls}>
            <option value="">{t("filter.actionAll")}</option>
            {AUDIT_ACTIONS.map((a) => (
              <option key={a} value={a}>
                {actionLabel(a)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          {t("filter.from")}
          <input type="date" name="from" defaultValue={filters.from} className={fieldCls} />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          {t("filter.to")}
          <input type="date" name="to" defaultValue={filters.to} className={fieldCls} />
        </label>
        <div className="flex gap-2 sm:col-span-2">
          <button type="submit" className={buttonVariants({ size: "lg" })}>
            {t("filter.apply")}
          </button>
          {filtered && (
            <Link href="/app/audit" className={buttonVariants({ size: "lg", variant: "outline" })}>
              {t("filter.reset")}
            </Link>
          )}
        </div>
      </form>

      {!result ? (
        <Card>
          <p role="alert" className="text-pos-danger">
            {t("error")}
          </p>
        </Card>
      ) : result.items.length === 0 ? (
        <Card>
          <EmptyState icon={ScrollText} title={t("empty")} />
        </Card>
      ) : (
        <ul className="flex flex-col gap-3">
          {result.items.map((r) => (
            <li key={r.id} className="flex flex-col gap-1 rounded-2xl border border-pos-line bg-white p-4 shadow-pos-card">
              <span className="flex flex-wrap items-center gap-2">
                <Badge tone="info">{actionLabel(r.action)}</Badge>
                <span className="text-sm text-pos-muted">{formatTashkent(r.createdAt)}</span>
              </span>
              <span className="break-words">{line(r.action, r.details)}</span>
              <span className="text-sm text-pos-muted">
                {r.user.fullName} · {t(`role.${r.user.role}`)}
              </span>
            </li>
          ))}
        </ul>
      )}
      {next && (
        <Link href={next} className={buttonVariants({ variant: "outline", size: "lg" })}>
          {t("more")}
        </Link>
      )}
    </PageBody>
  );
}
