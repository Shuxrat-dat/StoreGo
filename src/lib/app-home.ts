import { can, type Actor } from "@/lib/permissions";

// Два приложения на одном сервере (D66): «Касса» (/pos) — только продажа, «Кабинет» (/app) — управление магазином.
export const POS_HOME = "/pos";
export const OFFICE_HOME = "/app";

// Кассиру кабинет не нужен: всё для работы (продажа, смена, чеки и возвраты) есть в кассе.
export function canUseOffice(actor: Actor): boolean {
  return actor.role !== "CASHIER";
}

// Касса — для тех, кто может открывать смену (кладовщику недоступна).
export function canUsePos(actor: Actor): boolean {
  return can(actor, "shift.manage");
}

export function homePathFor(actor: Actor): string {
  return canUseOffice(actor) ? OFFICE_HOME : POS_HOME;
}

// Куда вернуть после входа (?next=). Только свои разделы, никаких внешних адресов.
export function safeNext(next: string | null | undefined): string | null {
  if (!next || next.startsWith("//") || next.includes("\\")) return null;
  for (const base of [POS_HOME, OFFICE_HOME]) {
    if (next === base || next.startsWith(`${base}/`)) return next;
  }
  return null;
}
