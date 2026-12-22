import { redirect } from "next/navigation";
import { NotificationsPanel } from "@/components/notifications/notifications-panel";
import { PageBody, PageHeader } from "@/components/ui/page";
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
    <PageBody width="md">
      <PageHeader title={t("settings.title")} />
      <NotificationsPanel locale={locale} state={state} outbox={outbox} canGrant={user.role === "OWNER"} role={user.role} />
    </PageBody>
  );
}
