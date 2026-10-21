import { redirect } from "next/navigation";
import { NotificationsPanel } from "@/components/notifications/notifications-panel";
import { AppError } from "@/lib/errors";
import { getNotifyT } from "@/lib/i18n/notify-server";
import { can } from "@/lib/permissions";
import { getSessionUser } from "@/lib/session";
import { getNotificationState, listOutbox } from "@/modules/notifications/service";

export default async function NotificationsPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  const { t, locale } = await getNotifyT();

  // Кассир и кладовщик без разрешения владельца страницу не видят.
  let state: Awaited<ReturnType<typeof getNotificationState>> | null = null;
  try {
    state = await getNotificationState(user);
  } catch (e) {
    if (!(e instanceof AppError && e.code === "FORBIDDEN")) throw e;
  }
  if (!state) redirect("/app");

  const outbox = can(user, "notifications.manage") ? (await listOutbox(user)).items : null;

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-5 px-4 py-6">
      <h1 className="text-2xl font-semibold">{t("settings.title")}</h1>
      <NotificationsPanel locale={locale} state={state} outbox={outbox} canGrant={user.role === "OWNER"} />
    </main>
  );
}
