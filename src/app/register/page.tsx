import { redirect } from "next/navigation";
import { RegisterForm } from "@/components/auth/register-form";
import { getSessionUser } from "@/lib/session";

export default async function RegisterPage() {
  if (await getSessionUser()) redirect("/app");
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-4 py-8">
      <RegisterForm />
    </main>
  );
}
