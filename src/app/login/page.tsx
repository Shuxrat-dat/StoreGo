import { redirect } from "next/navigation";
import { LoginForm } from "@/components/auth/login-form";
import { registrationOpen } from "@/lib/registration";
import { getSessionUser } from "@/lib/session";

export default async function LoginPage() {
  if (await getSessionUser()) redirect("/app");
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-4 py-8">
      <LoginForm showRegister={registrationOpen()} />
    </main>
  );
}
