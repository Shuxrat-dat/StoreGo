// Открытая регистрация магазинов (POST /auth/register и страница /register).
// ALLOW_REGISTRATION=true — открыта, false — закрыта. Не задано: открыта в dev и тестах, закрыта в production.
// В магазине первого владельца создаёт команда `npm run owner:create`.
export function registrationOpen(env: Record<string, string | undefined> = process.env): boolean {
  if (env.ALLOW_REGISTRATION === "true") return true;
  if (env.ALLOW_REGISTRATION === "false") return false;
  return env.NODE_ENV !== "production";
}
