import { AppError } from "@/lib/errors";

// Матрица прав — docs/REQUIREMENTS.md, раздел «Матрица ролей».
// Проверка выполняется на сервере (в сервисах), скрытие кнопок в UI — только удобство.
export const ROLES = ["OWNER", "ADMIN", "STOREKEEPER", "CASHIER"] as const;

export type Role = (typeof ROLES)[number];

export const ACTIONS = [
  "sales.create", // продажа
  "shift.manage", // открытие/закрытие смены
  "catalog.view", // товары и цены продажи: просмотр
  "catalog.edit", // товары и цены продажи: изменение
  "catalog.quickCreate", // быстрое заведение товара на кассе (название + цена): владелец, администратор, кассир (решение владельца)
  "stock.manage", // приход и склад
  "stock.stocktakePost", // ревизия (H2): провести или отменить — владелец и администратор; считать может кладовщик (stock.manage)
  "suppliers.pay", // долг поставщикам (H4): видеть долги и вносить оплаты — владелец и администратор
  "cost.view", // закупочные цены
  "revenue.view", // выручка (кассир — только своя смена)
  "profit.view", // прибыль (админ — по настройке владельца)
  "users.manage", // пользователи (админ — только кассиры и кладовщики)
  "audit.view", // журнал действий
  "notifications.receive", // получать отчёты в Telegram (кладовщик — только если владелец разрешил)
  "notifications.manage", // смотреть получателей и историю отправок, повторять отправку (выдаёт разрешения только владелец)
  "sales.refund", // возврат по чеку: владелец и администратор; кассир — только с отдельным разрешением владельца
  "sales.priceOverride", // ручная цена в чеке (G3): владелец и администратор; кассир — только с отдельным разрешением владельца
  "sales.debt", // продажа в долг (насия, H1): владелец и администратор; кассир — только с отдельным разрешением владельца
  "printer.manage", // принтер чеков: состояние, тестовая печать, открытие денежного ящика (владелец и администратор)
  "customers.use", // клиенты: поиск, создание и привязка к чеку на кассе (владелец, администратор, кассир)
  "customers.edit", // клиенты: список, карточка, история покупок, правка имени и телефона (владелец и администратор)
] as const;

export type Action = (typeof ACTIONS)[number];

export type Actor = { id: string; role: Role };

// Контекст для действий, зависящих от объекта.
export type PermissionResource = {
  shiftOwnerId?: string; // revenue.view: чья смена
  targetRole?: Role; // users.manage: роль управляемого пользователя
  adminProfitEnabled?: boolean; // profit.view: владелец включил прибыль для админа (по умолчанию нет, D19)
  notificationsGranted?: boolean; // notifications.receive: владелец разрешил кладовщику получать отчёты
  refundGranted?: boolean; // sales.refund: владелец разрешил кассиру оформлять возвраты
  priceOverrideGranted?: boolean; // sales.priceOverride: владелец разрешил кассиру менять цену в чеке
  debtGranted?: boolean; // sales.debt: владелец разрешил кассиру продавать в долг
};

const MANAGED_BY_ADMIN: readonly Role[] = ["CASHIER", "STOREKEEPER"];

export function can(actor: Actor, action: Action, resource: PermissionResource = {}): boolean {
  const { role } = actor;
  switch (action) {
    case "sales.create":
    case "shift.manage":
      return role === "OWNER" || role === "ADMIN" || role === "CASHIER";
    case "catalog.view":
      return true;
    case "catalog.edit":
    case "audit.view":
      return role === "OWNER" || role === "ADMIN";
    case "stock.manage":
    case "cost.view":
      return role === "OWNER" || role === "ADMIN" || role === "STOREKEEPER";
    case "revenue.view":
      if (role === "OWNER" || role === "ADMIN") return true;
      return role === "CASHIER" && resource.shiftOwnerId === actor.id;
    case "profit.view":
      if (role === "OWNER") return true;
      return role === "ADMIN" && resource.adminProfitEnabled === true;
    case "users.manage":
      if (role === "OWNER") return true;
      return role === "ADMIN" && resource.targetRole !== undefined && MANAGED_BY_ADMIN.includes(resource.targetRole);
    case "notifications.receive":
      if (role === "OWNER" || role === "ADMIN") return true;
      return role === "STOREKEEPER" && resource.notificationsGranted === true;
    case "notifications.manage":
    case "stock.stocktakePost":
    case "suppliers.pay":
    case "printer.manage":
    case "customers.edit":
      return role === "OWNER" || role === "ADMIN";
    case "customers.use":
    case "catalog.quickCreate":
      return role === "OWNER" || role === "ADMIN" || role === "CASHIER";
    case "sales.refund":
      if (role === "OWNER" || role === "ADMIN") return true;
      return role === "CASHIER" && resource.refundGranted === true;
    case "sales.priceOverride":
      if (role === "OWNER" || role === "ADMIN") return true;
      return role === "CASHIER" && resource.priceOverrideGranted === true;
    case "sales.debt":
      if (role === "OWNER" || role === "ADMIN") return true;
      return role === "CASHIER" && resource.debtGranted === true;
    default:
      return false;
  }
}

// Для сервисов: бросает FORBIDDEN (403), если действие запрещено.
export function assertCan(actor: Actor, action: Action, resource?: PermissionResource): void {
  if (!can(actor, action, resource)) throw new AppError("FORBIDDEN", "Forbidden");
}

// Список действий для /auth/me (подсказка UI). Условные права (своя смена кассира,
// кассиры и кладовщики для админа) включены; прибыль админа зависит от настройки
// владельца и здесь не отдаётся. Сервер всё равно проверяет каждое действие через can().
export function permissionsFor(actor: Actor): Action[] {
  const optimistic: PermissionResource = { shiftOwnerId: actor.id, targetRole: "CASHIER" };
  return ACTIONS.filter((action) => can(actor, action, optimistic));
}

// Закупочные цены скрываются на уровне данных: вызывать в запросах/сервисах до отдачи строки.
const COST_FIELDS = ["unitCost", "avgCost", "costAtSale"] as const;
type CostField = (typeof COST_FIELDS)[number];

export function omitCostFields<T extends object>(actor: Actor, row: T): Omit<T, CostField> & Partial<T> {
  if (can(actor, "cost.view")) return row;
  const copy: Record<string, unknown> = { ...(row as Record<string, unknown>) };
  for (const field of COST_FIELDS) delete copy[field];
  return copy as Omit<T, CostField> & Partial<T>;
}
