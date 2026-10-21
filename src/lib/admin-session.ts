import { cookies } from "next/headers";
import { ADMIN_SESSION_COOKIE } from "@/lib/admin-session-cookie";
import { AppError } from "@/lib/errors";
import { getCurrentAdmin, type CurrentAdmin } from "@/modules/platform/service";

// Проверка сессии администратора в серверных компонентах: cookie -> сервис platform. null — нет сессии.
export async function getAdminSession(): Promise<{ admin: CurrentAdmin; token: string } | null> {
  const token = (await cookies()).get(ADMIN_SESSION_COOKIE)?.value;
  if (!token) return null;
  try {
    return { admin: await getCurrentAdmin(token), token };
  } catch (e) {
    if (e instanceof AppError && e.code === "UNAUTHENTICATED") return null;
    throw e;
  }
}
