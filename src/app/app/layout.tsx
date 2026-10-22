import { redirect } from "next/navigation";
import { navFor } from "@/components/shell/nav";
import { OfficeShell } from "@/components/shell/office-shell";
import type { MessageKey } from "@/lib/i18n/messages";
import { getT } from "@/lib/i18n/server";
import { getSessionUser } from "@/lib/session";

// Общая оболочка кабинета: панель слева (на экране кассы не показывается, у неё своя).
export default async function AppLayout({ children }: LayoutProps<"/app">) {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  const { t, locale } = await getT();
  return (
    <OfficeShell
      locale={locale}
      items={navFor(user)}
      userName={user.fullName}
      roleLabel={t(`role.${user.role}` as MessageKey)}
      storeName={user.storeName ?? ""}
    >
      {children}
    </OfficeShell>
  );
}
