import { readSessionToken } from "@/lib/session-cookie";
import { getCurrentUser } from "@/modules/auth/service";

// Текущий пользователь по cookie запроса или UNAUTHENTICATED (401).
export function requireUser(request: Request) {
  return getCurrentUser(readSessionToken(request));
}
