import { cookies } from "next/headers";
import { AppError } from "@/lib/errors";
import { SESSION_COOKIE } from "@/lib/session-cookie";
import { getCurrentUser, type CurrentUser } from "@/modules/auth/service";

// Проверка сессии в серверных компонентах: cookie -> сервис auth. null — нет сессии.
export async function getSessionUser(): Promise<CurrentUser | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  try {
    return await getCurrentUser(token);
  } catch (e) {
    if (e instanceof AppError && e.code === "UNAUTHENTICATED") return null;
    throw e;
  }
}
