import { redirect } from "next/navigation";
import { AuthShell } from "@/components/auth/auth-shell";
import { LoginForm } from "@/components/auth/login-form";
import { getT } from "@/lib/i18n/server";
import { registrationOpen } from "@/lib/registration";
import { getSessionUser } from "@/lib/session";

export default async function LoginPage() {
  if (await getSessionUser()) redirect("/app");
  const { t } = await getT();
  return (
    <main className="flex flex-1 flex-col">
      <AuthShell tagline={t("app.description")}>
        <LoginForm showRegister={registrationOpen()} />
      </AuthShell>
    </main>
  );
}
