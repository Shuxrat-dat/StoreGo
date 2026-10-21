import { redirect } from "next/navigation";
import { getAdminSession } from "@/lib/admin-session";

export default async function AdminHomePage() {
  redirect((await getAdminSession()) ? "/admin/leads" : "/admin/login");
}
