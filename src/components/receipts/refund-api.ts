import { newClientUuid } from "@/components/kassa/sale-api";
import type { RefundKey } from "@/lib/i18n/refund-messages";
import type { PaidMethod, PayMethod, RefundItemState } from "./refund-math";

export { newClientUuid };

export type RefundDoc = {
  id: string;
  number: number;
  saleId: string;
  shiftId: string;
  createdAt: string;
  total: string;
  reason: string;
  fiscalStatus: string;
  items: { saleItemId: string; productId: string; name: string; unitCode: string; qty: string; unitPrice: string; lineTotal: string; packageName?: string | null; unitQty?: string }[];
  payments: { method: PaidMethod; amount: string; manual: boolean }[];
};

// customerDebt — текущий долг клиента, если чек был в долг (H1); иначе null.
export type RefundList = { saleId: string; items: RefundItemState[]; refunds: RefundDoc[]; customerDebt?: string | null };

// Чек в том виде, в котором его отдаёт listSales (без себестоимости).
export type SaleView = {
  id: string;
  number: number;
  createdAt: string;
  total: string;
  items: { name: string; unitCode: string; qty: string; unitPrice: string; lineTotal: string; packageName?: string | null; unitQty?: string }[];
  payments: { method: PaidMethod; amount: string }[];
};

export type RefundPayload = {
  clientUuid: string;
  shiftId: string;
  reason: string;
  items: { saleItemId: string; qty: string }[];
  payments: { method: PayMethod; amount: string }[];
};

export type RefundResult = { ok: true; refund: RefundDoc } | { ok: false; key: RefundKey };

export async function fetchRefundList(saleId: string): Promise<RefundList | null> {
  try {
    const res = await fetch(`/api/v1/sales/${saleId}/refunds`);
    return res.ok ? ((await res.json()) as RefundList) : null;
  } catch {
    return null;
  }
}

export async function postRefund(saleId: string, payload: RefundPayload): Promise<RefundResult> {
  try {
    const res = await fetch(`/api/v1/sales/${saleId}/refunds`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => null);
    if (res.ok) return { ok: true, refund: data as RefundDoc };
    const code: string | undefined = data?.error?.code;
    const message: string = data?.error?.message ?? "";
    if (code === "FORBIDDEN") return { ok: false, key: "error.forbidden" };
    if (code === "NOT_FOUND") return { ok: false, key: "error.notFound" };
    if (code === "VALIDATION_ERROR") {
      if (message === "Shift is not open") return { ok: false, key: "error.shift" };
      if (message.includes("exceeds the sold quantity") || message.includes("Quantity is not allowed")) return { ok: false, key: "error.qty" };
      if (message.includes("exceeds the amount paid")) return { ok: false, key: "error.cap" };
      if (message.includes("Payments do not match")) return { ok: false, key: "error.payments" };
      return { ok: false, key: "error.validation" };
    }
    return { ok: false, key: "error.unknown" };
  } catch {
    return { ok: false, key: "error.network" };
  }
}
