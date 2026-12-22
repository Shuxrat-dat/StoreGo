import type { MessageKey } from "@/lib/i18n/messages";

// Чек в том виде, в котором его возвращает POST /api/v1/sales.
export type ReceiptView = {
  id: string;
  number: number;
  createdAt: string;
  total: string;
  fiscalStatus: string;
  // packageName и unitQty — упаковка (F1b): qty и unitPrice за упаковку; catalogPrice — каталожная цена при ручной цене (G3).
  items: { productId: string; name: string; unitCode: string; qty: string; unitPrice: string; lineTotal: string; packageName?: string | null; unitQty?: string; catalogPrice?: string | null }[];
  payments: { method: "CASH" | "CARD" | "COINS" | "DEBT"; amount: string }[];
  negativeStock?: string[];
  // Клиент чека и его монеты (K2a); loyalty есть только в ответе на оплату.
  customer?: { id: string; name: string } | null;
  loyalty?: { redeemed: number; accrued: number; welcome: number; balance: number } | null;
  // Чек в долг (H1): остаток долга клиента после чека; есть только в ответе на оплату.
  debt?: { balance: string } | null;
};

export type SalePayload = {
  clientUuid: string;
  shiftId: string;
  customerId?: string | null;
  items: { productId: string; packageId?: string; qty: string; unitPrice: string; manualPrice?: boolean }[];
  payments: { method: "CASH" | "CARD" | "COINS" | "DEBT"; amount: string }[];
};

// retryable — можно повторить с тем же clientUuid (сеть, истёкшая сессия: чек не создавался); refresh — данные кассы устарели,
// нужно обновить страницу; sessionExpired — сессия истекла, нужен повторный вход (корзина остаётся на экране).
export type SaleResult =
  | { ok: true; receipt: ReceiptView }
  | { ok: false; messageKey: MessageKey; retryable: boolean; refresh: boolean; sessionExpired?: boolean };

// client_uuid чека (UUID v4). crypto.randomUUID есть только в защищённом контексте (https, localhost),
// поэтому для кассы в локальной сети по http — запасной вариант на crypto.getRandomValues.
export function newClientUuid(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export async function postSale(payload: SalePayload): Promise<SaleResult> {
  try {
    const res = await fetch("/api/v1/sales", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => null);
    if (res.ok) return { ok: true, receipt: data as ReceiptView };
    const code: string | undefined = data?.error?.code;
    const message: string | undefined = data?.error?.message;
    if (code === "UNAUTHENTICATED" || res.status === 401) {
      return { ok: false, messageKey: "pos.session.expired", retryable: true, refresh: false, sessionExpired: true };
    }
    if (code === "VALIDATION_ERROR" && message === "Price has changed") {
      return { ok: false, messageKey: "pos.sale.error.price", retryable: false, refresh: true };
    }
    if (code === "VALIDATION_ERROR" && message === "Shift is not open") {
      return { ok: false, messageKey: "pos.sale.error.shift", retryable: false, refresh: true };
    }
    // Монеты (K2a): баланс или лимит изменились с момента выбора клиента — нужно обновить данные клиента.
    const reason: string | undefined = data?.error?.details?.reason;
    if (code === "VALIDATION_ERROR" && (reason === "COINS_LIMIT" || reason === "COINS_BALANCE" || reason === "COINS_INVALID")) {
      return { ok: false, messageKey: "pos.sale.error.coins", retryable: false, refresh: false };
    }
    // В долг (H1): нет клиента в чеке или у кассира нет разрешения владельца.
    if (reason === "DEBT_NO_CUSTOMER" || (code === "FORBIDDEN" && payload.payments.some((p) => p.method === "DEBT"))) {
      return { ok: false, messageKey: "pos.sale.error.debt", retryable: false, refresh: false };
    }
    const byCode: Record<string, MessageKey> = {
      VALIDATION_ERROR: "error.validation",
      FORBIDDEN: "error.forbidden",
      NOT_FOUND: "error.notFound",
    };
    return { ok: false, messageKey: (code && byCode[code]) || "error.unknown", retryable: false, refresh: code === "NOT_FOUND" };
  } catch {
    return { ok: false, messageKey: "error.network", retryable: true, refresh: false };
  }
}
