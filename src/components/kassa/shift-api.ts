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

export type RegisterOption = { id: string; name: string };

export type ShiftResult =
  | { ok: true; shift: ShiftView }
  | { ok: false; messageKey: MessageKey };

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
  UNAUTHENTICATED: "error.forbidden",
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
    return { ok: false, messageKey: ERROR_BY_CODE[data?.error?.code] ?? "error.unknown" };
  } catch {
    return { ok: false, messageKey: "error.network" };
  }
}

export const openShiftRequest = (registerId: string, openingCash: string) =>
  post("shifts/open", { registerId, openingCash });

export const closeShiftRequest = (shiftId: string, countedCash: string) =>
  post(`shifts/${shiftId}/close`, { countedCash });
