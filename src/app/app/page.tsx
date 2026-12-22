import { AlertTriangle, ArrowRight, CheckCircle2, Clock } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { formatTime } from "@/components/kassa/time";
import { navFor } from "@/components/shell/nav";
import { POS_HOME } from "@/lib/app-home";
import { NAV_ICONS } from "@/components/shell/nav-icons";
import type { MessageKey } from "@/lib/i18n/messages";
import { getT } from "@/lib/i18n/server";
import { getShellT } from "@/lib/i18n/shell-server";
import { can } from "@/lib/permissions";
import { getSessionUser } from "@/lib/session";
import { listLowStock } from "@/modules/inventory/service";
import { getCurrentShift } from "@/modules/shifts/service";
import { getPlanOf } from "@/modules/tenants/service";

// Главная кабинета: приветствие, состояние смены и склада, плитки разделов по правам роли.
export default async function AppHomePage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  const { t } = await getT();
  const { t: ts } = await getShellT();
  const sections = navFor(user, await getPlanOf(user)).filter((i) => i.key !== "home");
  const [shift, low] = await Promise.all([
    can(user, "shift.manage") ? getCurrentShift(user) : Promise.resolve(null),
    can(user, "stock.manage") ? listLowStock(user) : Promise.resolve(null),
  ]);
  const showShift = can(user, "shift.manage");

  return (
    <div className="flex flex-col gap-8 p-5 sm:p-8">
      <header>
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{ts("home.greeting", { name: user.fullName })}</h1>
        <p className="mt-1 text-pos-muted">{ts("home.sub", { store: user.storeName ?? "", role: t(`role.${user.role}` as MessageKey) })}</p>
      </header>

      {(showShift || low !== null) && (
        <section className="grid gap-4 md:grid-cols-2">
          {showShift && (
            <div className="flex flex-col gap-3 rounded-2xl border border-pos-line bg-pos-tint p-5">
              <div className="flex items-center gap-3">
                <span className="flex size-11 items-center justify-center rounded-xl bg-white text-pos-primary shadow-pos-card">
                  <Clock className="size-5" aria-hidden />
                </span>
                <div>
                  <div className="text-sm font-semibold text-pos-muted">{ts("home.shift.title")}</div>
                  <div className="text-lg font-bold">{shift ? ts("home.shift.open", { time: formatTime(shift.openedAt) }) : ts("home.shift.closed")}</div>
                </div>
              </div>
              <p className="text-sm text-pos-muted">{shift ? ts("home.shift.register", { name: shift.registerName }) : ts("home.shift.closedHint")}</p>
              <Link href={POS_HOME} target="_blank" className="inline-flex h-11 items-center gap-2 self-start rounded-xl bg-pos-primary px-4 text-sm font-semibold text-white hover:brightness-110">
                {ts("home.shift.go")}
                <ArrowRight className="size-4" aria-hidden />
              </Link>
            </div>
          )}
          {low !== null && (
            <div className={`flex flex-col gap-3 rounded-2xl border p-5 ${low.total > 0 ? "border-amber-200 bg-pos-warning-soft" : "border-pos-line bg-pos-tint"}`}>
              <div className="flex items-center gap-3">
                <span className={`flex size-11 items-center justify-center rounded-xl bg-white shadow-pos-card ${low.total > 0 ? "text-pos-warning" : "text-pos-success"}`}>
                  {low.total > 0 ? <AlertTriangle className="size-5" aria-hidden /> : <CheckCircle2 className="size-5" aria-hidden />}
                </span>
                <div>
                  <div className="text-sm font-semibold text-pos-muted">{ts("home.low.title")}</div>
                  <div className="text-lg font-bold">{low.total > 0 ? ts("home.low.count", { count: low.total }) : ts("home.low.none")}</div>
                </div>
              </div>
              <p className="text-sm text-pos-muted">{low.total > 0 ? low.items.slice(0, 3).map((i) => i.name).join(", ") : ts("home.low.noneHint")}</p>
              <Link href="/app/stock" className="inline-flex h-11 items-center gap-2 self-start rounded-xl border border-pos-line bg-white px-4 text-sm font-semibold hover:bg-pos-tint">
                {ts("home.low.go")}
                <ArrowRight className="size-4" aria-hidden />
              </Link>
            </div>
          )}
        </section>
      )}

      <section>
        <h2 className="mb-3 text-lg font-bold">{ts("home.sections")}</h2>
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {sections.map((item) => {
            const Icon = NAV_ICONS[item.key];
            return (
              <li key={item.key}>
                <Link
                  href={item.href}
                  className="group flex h-full items-center gap-4 rounded-2xl border border-pos-line bg-white p-4 shadow-pos-card transition hover:-translate-y-0.5 hover:border-pos-primary/40 hover:shadow-md"
                >
                  <span className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-pos-primary-soft text-pos-primary">
                    <Icon className="size-6" aria-hidden />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold">
                      {ts(`nav.${item.key}` as "nav.home")}
                      {item.locked && <span className="ml-2 rounded-full bg-pos-primary-soft px-2 py-0.5 text-xs font-semibold text-pos-primary">{ts("plan.locked", { plan: item.locked })}</span>}
                    </span>
                    <span className="block text-sm text-pos-muted">{ts(`tile.${item.key}` as "tile.receipts")}</span>
                  </span>
                  <ArrowRight className="size-4 shrink-0 text-pos-muted transition group-hover:translate-x-0.5 group-hover:text-pos-primary" aria-hidden />
                </Link>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
