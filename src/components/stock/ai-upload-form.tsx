"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useT } from "@/lib/i18n/client";
import { stockAiTranslate, stockAiMessages, type StockAiKey } from "@/lib/i18n/stock-ai-messages";

// Загрузка накладной (AI1): файл → сервер проверяет тип по содержимому и разбирает. Ошибку показываем понятным текстом.
export function AiUploadForm() {
  const router = useRouter();
  const { locale } = useT();
  const t = (key: StockAiKey, vars?: Record<string, string | number>) => stockAiTranslate(locale, key, vars);
  const input = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send(file: File) {
    setPending(true);
    setError(null);
    try {
      const body = new FormData();
      body.append("file", file);
      const res = await fetch("/api/v1/stock-ai/documents", { method: "POST", body });
      const data = await res.json().catch(() => null);
      if (res.ok) {
        router.push(`/app/stock/ai/${data.id}`);
        return;
      }
      const reason: string | undefined = data?.error?.details?.reason;
      const key = `err.${reason}` as StockAiKey;
      setError(reason && key in stockAiMessages[locale] ? t(key) : t("err.generic"));
      if (reason === "DUPLICATE" && data?.error?.details?.documentId) router.push(`/app/stock/ai/${data.error.details.documentId}`);
    } catch {
      setError(t("err.generic"));
    }
    setPending(false);
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-pos-muted">{t("uploadHint")}</p>
      <input
        ref={input}
        type="file"
        accept=".xlsx,.csv,.jpg,.jpeg,.png,.pdf"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void send(file);
        }}
      />
      <Button type="button" size="lg" disabled={pending} onClick={() => input.current?.click()} className="w-fit">
        {pending ? t("uploading") : t("upload")}
      </Button>
      <p className="text-xs text-pos-muted">{t("privacy")}</p>
      {error && (
        <p role="alert" className="text-sm font-medium text-pos-danger">
          {error}
        </p>
      )}
    </div>
  );
}

// Повтор разбора после ошибки без новой загрузки.
export function AiRetryButton({ id }: { id: string }) {
  const router = useRouter();
  const { locale } = useT();
  const [pending, setPending] = useState(false);
  return (
    <Button
      type="button"
      size="lg"
      disabled={pending}
      className="w-fit"
      onClick={async () => {
        setPending(true);
        await fetch(`/api/v1/stock-ai/documents/${id}/retry`, { method: "POST" }).catch(() => null);
        setPending(false);
        router.refresh();
      }}
    >
      {stockAiTranslate(locale, pending ? "retrying" : "retry")}
    </Button>
  );
}
