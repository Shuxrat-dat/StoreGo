import type { MessageKey } from "@/lib/i18n/messages";

// Смена в виде, в котором её отдаёт API (суммы — строки с двумя знаками, время — ISO).
export type ShiftView = {
  id: string;
  registerId: string;
  registerName: string;
  openedAt: string;
  closedAt: string | null;
  openingCash: string;
  expectedCash?: string;
  countedCash?: string;
  difference?: string;
};

// busy — касса занята открытой сменой: кто и с какого времени (mine — смена самого пользователя).
export type RegisterBusy = { cashierName: string; openedAt: string; mine: boolean };
export type RegisterOption = { id: string; name: string; busy: RegisterBusy | null };

// Почему сервер отказал в открытии смены (поле error.details ответа 409).
export type OpenConflict =
  | { reason: "OWN_SHIFT_OPEN"; registerName: string; openedAt: string }
  | { reason: "REGISTER_BUSY"; registerName: string; cashierName: string; openedAt: string }
  | { reason: "RETRY" };

export type ShiftResult =
  | { ok: true; shift: ShiftView }
  | { ok: false; messageKey: MessageKey; conflict?: OpenConflict; sessionExpired?: boolean };

// Выбранная касса, если она свободна; иначе первая свободная; иначе пусто (все заняты).
export function pickRegister(registers: RegisterOption[], selectedId: string): string {
  const free = registers.filter((r) => r.busy === null);
  return free.find((r) => r.id === selectedId)?.id ?? free[0]?.id ?? "";
}

// Подробности конфликта из ответа сервера; незнакомый или неполный формат — без подробностей.
export function parseConflict(details: unknown): OpenConflict | undefined {
  if (typeof details !== "object" || details === null) return undefined;
  const d = details as Record<string, unknown>;
  const text = (v: unknown) => (typeof v === "string" ? v : "");
  if (d.reason === "OWN_SHIFT_OPEN") return { reason: "OWN_SHIFT_OPEN", registerName: text(d.registerName), openedAt: text(d.openedAt) };
  if (d.reason === "REGISTER_BUSY") return { reason: "REGISTER_BUSY", registerName: text(d.registerName), cashierName: text(d.cashierName), openedAt: text(d.openedAt) };
  if (d.reason === "RETRY") return { reason: "RETRY" };
  return undefined;
}

// Сумма: целая часть до 12 цифр и не больше двух знаков после запятой; запятая допустима.
export function normalizeAmount(input: string): string | null {
  const value = input.trim().replace(",", ".");
  return /^\d{1,12}(\.\d{1,2})?$/.test(value) ? value : null;
}

const ERROR_BY_CODE: Record<string, MessageKey> = {
  CONFLICT: "pos.shift.error.conflict",
  VALIDATION_ERROR: "error.validation",
  FORBIDDEN: "error.forbidden",
  NOT_FOUND: "error.notFound",
  UNAUTHENTICATED: "pos.session.expired",
};

async function post(path: string, body: unknown): Promise<ShiftResult> {
  try {
    const res = await fetch(`/api/v1/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (res.ok) return { ok: true, shift: (await res.json()) as ShiftView };
    const data = await res.json().catch(() => null);
    const sessionExpired = data?.error?.code === "UNAUTHENTICATED" || res.status === 401;
    return {
      ok: false,
      messageKey: ERROR_BY_CODE[data?.error?.code] ?? (sessionExpired ? "pos.session.expired" : "error.unknown"),
      conflict: parseConflict(data?.error?.details),
      ...(sessionExpired ? { sessionExpired: true } : {}),
    };
  } catch {
    return { ok: false, messageKey: "error.network" };
  }
}

export const openShiftRequest = (registerId: string, openingCash: string) =>
  post("shifts/open", { registerId, openingCash });

export const closeShiftRequest = (shiftId: string, countedCash: string) =>
  post(`shifts/${shiftId}/close`, { countedCash });
