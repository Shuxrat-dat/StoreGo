"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useT } from "@/lib/i18n/client";
import type { MessageKey } from "@/lib/i18n/messages";

// Удалить товар или вернуть его из архива (G2, D90). Сервер сам решает: без истории — удаление, с историей — архив.
// afterDelete — куда перейти после удаления (из карточки товара — в список); в списке просто обновляем страницу.
export function ProductRemove({ productId, name, archived, afterDelete }: { productId: string; name: string; archived: boolean; afterDelete?: string }) {
  const router = useRouter();
  const { t } = useT();
  const [confirm, setConfirm] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send(method: "DELETE" | "POST") {
    setPending(true);
    setError(null);
    let key: MessageKey | null = null;
    try {
      const res = await fetch(`/api/v1/products/${productId}${method === "POST" ? "/restore" : ""}`, { method });
      if (!res.ok) {
        const code = (await res.json().catch(() => null))?.error?.code;
        key = code === "FORBIDDEN" ? "error.forbidden" : code === "NOT_FOUND" ? "error.notFound" : "error.unknown";
      }
    } catch {
      key = "error.network";
    }
    setPending(false);
    if (key) {
      setError(t(key));
      return;
    }
    setConfirm(false);
    if (method === "DELETE" && afterDelete) router.push(afterDelete);
    router.refresh();
  }

  if (archived) {
    return (
      <div className="flex flex-col gap-2">
        <Button type="button" size="lg" variant="outline" disabled={pending} onClick={() => void send("POST")} className="h-11 self-start">
          {t("products.restore")}
        </Button>
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      {!confirm && (
        <Button type="button" size="lg" variant="outline" disabled={pending} onClick={() => setConfirm(true)} className="h-11 self-start text-red-700 hover:bg-red-50 hover:text-red-800">
          {t("products.delete")}
        </Button>
      )}
      {confirm && (
        <div role="alertdialog" aria-labelledby={`delete-${productId}`} className="flex flex-col gap-3 rounded-md border border-amber-300 bg-amber-50 p-3">
          <p id={`delete-${productId}`} className="text-base text-amber-900">
            {t("products.deleteConfirm", { name })}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="lg" variant="destructive" disabled={pending} onClick={() => void send("DELETE")}>
              {t("products.deleteYes")}
            </Button>
            <Button type="button" size="lg" variant="outline" disabled={pending} onClick={() => setConfirm(false)}>
              {t("products.deleteNo")}
            </Button>
          </div>
        </div>
      )}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </div>
  );
}
