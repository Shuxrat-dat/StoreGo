import { z } from "zod";
import { EVENT_TYPES, normalizeEvents, type EventType } from "./event-types";

// Настройки отчётов получателя: блоки, режим и время отправки (Asia/Tashkent). Чистая логика без базы и Telegram.
// Расходов в системе нет, поэтому блока «расходы» нет; прибыль — выручка минус себестоимость проданного (только владельцу).

export const REPORT_TYPES = ["sales", "payments", "refunds", "profit", "top_products", "cashiers", "low_stock"] as const;
export type ReportType = (typeof REPORT_TYPES)[number];

export const SCHEDULE_MODES = ["DAILY", "WEEKLY", "SHIFT_CLOSE"] as const;
export type ScheduleMode = (typeof SCHEDULE_MODES)[number];

// Время задаётся с шагом 5 минут.
export const TIME_STEP_MINUTES = 5;
const DAY_MINUTES = 1440;

// morning — утренняя сводка за вчера в 09:00 (Ташкент); включена по умолчанию, не зависит от режима вечернего отчёта.
// events — включённые мгновенные уведомления (возврат, открытие смены, остатки, смена цены).
export type ReportSettings = { types: ReportType[]; mode: ScheduleMode; minutes: number; weeklyDay: number; morning: boolean; events: EventType[] };

// Утреннюю сводку и закупку получают владелец и администратор; кладовщик (с разрешением владельца) — только закупку без денег.
export const canReceiveMorning = (role: string): boolean => role === "OWNER" || role === "ADMIN" || role === "STOREKEEPER";

// По умолчанию: продажи, оплаты, возвраты, топ товаров, мало товара; ежедневно в 22:00; недельный отчёт — в воскресенье (7).
// Сводка по кассирам и прибыль включаются вручную.
export const DEFAULT_SETTINGS: ReportSettings = {
  types: ["sales", "payments", "refunds", "top_products", "low_stock"],
  mode: "DAILY",
  minutes: 22 * 60,
  weeklyDay: 7,
  morning: true,
  events: [...EVENT_TYPES],
};

// Что можно менять: каждое поле необязательно, лишних полей нет.
export const reportSettingsSchema = z
  .object({
    types: z.array(z.enum(REPORT_TYPES)).min(1).max(REPORT_TYPES.length).optional(),
    mode: z.enum(SCHEDULE_MODES).optional(),
    minutes: z
      .number()
      .int()
      .min(0)
      .max(DAY_MINUTES - 1)
      .refine((m) => m % TIME_STEP_MINUTES === 0, "Time must be a multiple of 5 minutes")
      .optional(),
    weeklyDay: z.number().int().min(1).max(7).optional(),
    morning: z.boolean().optional(),
    events: z.array(z.enum(EVENT_TYPES)).max(EVENT_TYPES.length).optional(),
  })
  .strict();
export type ReportSettingsInput = z.infer<typeof reportSettingsSchema>;

// Блоки в каноническом порядке, без повторов и неизвестных значений.
export function sortTypes(types: readonly string[]): ReportType[] {
  return REPORT_TYPES.filter((t) => types.includes(t));
}

// Кладовщик получает только «мало товара»; деньги ему недоступны независимо от настроек.
// Прибыль видит только владелец (profit.view; флага «админу можно» в системе нет).
export function allowedTypesForRole(role: string): ReportType[] {
  if (role === "STOREKEEPER") return ["low_stock"];
  return role === "OWNER" ? [...REPORT_TYPES] : REPORT_TYPES.filter((t) => t !== "profit");
}

// Приводит выбор к разрешённому для роли; пустой выбор не бывает — берутся блоки по умолчанию, разрешённые роли.
export function normalizeTypes(types: readonly string[], role: string): ReportType[] {
  const allowed = allowedTypesForRole(role);
  const kept = sortTypes(types).filter((t) => allowed.includes(t));
  return kept.length > 0 ? kept : DEFAULT_SETTINGS.types.filter((t) => allowed.includes(t));
}

// Переключатель блока: последний включённый выключить нельзя (отчёт не может быть пустым).
export function toggleType(types: readonly ReportType[], type: ReportType, role = "OWNER"): ReportType[] {
  if (!allowedTypesForRole(role).includes(type)) return normalizeTypes(types, role);
  if (types.includes(type)) return types.length > 1 ? sortTypes(types.filter((t) => t !== type)) : sortTypes(types);
  return sortTypes([...types, type]);
}

// Сдвиг времени по кругу суток: 23:30 + 60 = 00:30.
export function shiftMinutes(minutes: number, delta: number): number {
  return (((minutes + delta) % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES;
}

export function formatMinutes(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

// "22:30" -> 1350; не по шагу или вне суток — null.
export function parseTime(text: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(text.trim());
  if (!m) return null;
  const minutes = Number(m[1]) * 60 + Number(m[2]);
  return Number(m[1]) < 24 && Number(m[2]) < 60 && minutes % TIME_STEP_MINUTES === 0 ? minutes : null;
}

// Из строки базы: неизвестные значения заменяются значениями по умолчанию.
export function settingsFromRow(
  row: { reportTypes: readonly string[]; scheduleMode: string; sendMinutes: number; weeklyDay: number; morningEnabled?: boolean; eventTypes?: readonly string[] },
  role: string,
): ReportSettings {
  const mode = (SCHEDULE_MODES as readonly string[]).includes(row.scheduleMode) ? (row.scheduleMode as ScheduleMode) : DEFAULT_SETTINGS.mode;
  return {
    types: normalizeTypes(row.reportTypes, role),
    mode,
    minutes: row.sendMinutes >= 0 && row.sendMinutes < DAY_MINUTES ? row.sendMinutes : DEFAULT_SETTINGS.minutes,
    weeklyDay: row.weeklyDay >= 1 && row.weeklyDay <= 7 ? row.weeklyDay : DEFAULT_SETTINGS.weeklyDay,
    morning: row.morningEnabled ?? DEFAULT_SETTINGS.morning,
    // Нет данных (запись без колонки) — все виды, разрешённые роли.
    events: normalizeEvents(row.eventTypes ?? DEFAULT_SETTINGS.events, role),
  };
}
