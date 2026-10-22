import { redirect } from "next/navigation";
import { AuthShell } from "@/components/auth/auth-shell";
import { RegisterForm } from "@/components/auth/register-form";
import { getT } from "@/lib/i18n/server";
import { registrationOpen } from "@/lib/registration";
import { getSessionUser } from "@/lib/session";

export default async function RegisterPage() {
  if (!registrationOpen()) redirect("/login");
  if (await getSessionUser()) redirect("/app");
  const { t } = await getT();
  return (
    <main className="flex flex-1 flex-col">
      <AuthShell tagline={t("app.description")}>
        <RegisterForm />
      </AuthShell>
    </main>
  );
}
