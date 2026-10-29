import { redirect } from "next/navigation";
import { AuthShell } from "@/components/auth/auth-shell";
import { LoginForm } from "@/components/auth/login-form";
import { homePathFor, safeNext } from "@/lib/app-home";
import { getT } from "@/lib/i18n/server";
import { registrationOpen } from "@/lib/registration";
import { getSessionUser } from "@/lib/session";

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const raw = (await searchParams).next;
  const next = safeNext(typeof raw === "string" ? raw : null);
  const user = await getSessionUser();
  if (user) redirect(next ?? homePathFor(user));
  const { t } = await getT();
  return (
    <main className="flex flex-1 flex-col">
      <AuthShell tagline={t("app.description")}>
        <LoginForm showRegister={registrationOpen()} returnTo={next} />
      </AuthShell>
    </main>
  );
}
