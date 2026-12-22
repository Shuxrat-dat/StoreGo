import { hash } from "@node-rs/argon2";
import type { Client } from "pg";
import { normalizeLogin } from "../../src/modules/auth/schema";

const ARGON2ID = 2;
export const MIN_OWNER_PASSWORD = 10;

export type OwnerInput = { tenantName: string; storeName: string; fullName: string; login: string; password: string };

// Создаёт магазин, кассу и владельца через ту же SQL-функцию, что и регистрация (auth_register_tenant).
// Подключение — под владельцем схемы (MIGRATION_DATABASE_URL). Существующий логин не перезаписывается.
export async function createOwner(db: Client, input: OwnerInput) {
  const tenantName = input.tenantName.trim();
  const storeName = input.storeName.trim();
  const fullName = input.fullName.trim();
  if (!tenantName || tenantName.length > 100) throw new Error("Название компании: от 1 до 100 символов.");
  if (!storeName || storeName.length > 100) throw new Error("Название магазина: от 1 до 100 символов.");
  if (!fullName || fullName.length > 100) throw new Error("Имя владельца: от 1 до 100 символов.");
  const login = normalizeLogin(input.login);
  if (!login) throw new Error("Логин: email или телефон в формате +998XXXXXXXXX.");
  if (input.password.length < MIN_OWNER_PASSWORD) throw new Error(`Пароль короче ${MIN_OWNER_PASSWORD} символов.`);

  const passwordHash = await hash(input.password, { algorithm: ARGON2ID });
  try {
    const { rows } = await db.query("SELECT * FROM auth_register_tenant($1, $2, $3, $4, $5)", [tenantName, storeName, login, passwordHash, fullName]);
    return { tenantId: rows[0].tenant_id as string, storeId: rows[0].store_id as string, userId: rows[0].user_id as string, login };
  } catch (e) {
    if (String(e).includes("users_login_key")) throw new Error("Пользователь с таким логином уже существует, ничего не изменено.");
    throw e;
  }
}

// Сброс пароля владельца командой на компьютере магазина (из интерфейса сброса нет, у владельца нет «вышестоящего»).
// Меняется только пароль существующего владельца; все его сессии закрываются, вход возможен только с новым паролем.
export async function resetOwnerPassword(db: Client, input: { login: string; password: string }) {
  const login = normalizeLogin(input.login);
  if (!login) throw new Error("Логин: email или телефон в формате +998XXXXXXXXX.");
  if (input.password.length < MIN_OWNER_PASSWORD) throw new Error(`Пароль короче ${MIN_OWNER_PASSWORD} символов.`);

  const passwordHash = await hash(input.password, { algorithm: ARGON2ID });
  const { rows } = await db.query("UPDATE users SET password_hash = $1, updated_at = now() WHERE login = $2 AND role = 'OWNER' RETURNING id", [passwordHash, login]);
  if (rows.length === 0) throw new Error("Владелец с таким логином не найден, ничего не изменено.");
  await db.query("DELETE FROM sessions WHERE user_id = $1", [rows[0].id]);
  return { login };
}
