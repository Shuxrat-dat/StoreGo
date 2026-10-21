import { redirect } from "next/navigation";
import { AdminLoginForm } from "@/components/admin/login-form";
import { getAdminSession } from "@/lib/admin-session";
import { getAdminT } from "@/lib/i18n/admin-server";

export default async function AdminLoginPage() {
  if (await getAdminSession()) redirect("/admin/leads");
  const { t } = await getAdminT();
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-4 py-8">
      <AdminLoginForm
        labels={{
          title: t("admin.login.title"),
          login: t("admin.field.login"),
          password: t("admin.field.password"),
          submit: t("admin.login.submit"),
          required: t("admin.error.required"),
          errors: {
            invalid: t("admin.error.invalid"),
            locked: t("admin.error.locked"),
            network: t("admin.error.network"),
            generic: t("admin.error.generic"),
            origin: t("admin.error.origin"),
            conflict: t("admin.error.conflict"),
            phoneOpen: t("admin.error.phoneOpen"),
            notFound: t("admin.error.notFound"),
            unauth: t("admin.error.unauth"),
          },
        }}
      />
    </main>
  );
}
