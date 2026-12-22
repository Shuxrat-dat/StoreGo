"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";

export type BaseLoaderLabels = {
  load: string;
  confirm: string;
  running: string;
  done: string; // {added}, {skipped}
  error: string;
  busy: string;
};

// Кнопка «Загрузить готовую базу товаров» (B4): копирует одобренные товары общего справочника в каталог магазина с ценой 0.
export function BaseLoader({ available, labels }: { available: number; labels: BaseLoaderLabels }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  async function run() {
    if (!window.confirm(labels.confirm)) return;
    setPending(true);
    setMessage(null);
    try {
      const res = await fetch("/api/v1/catalog/base", { method: "POST" });
      if (res.ok) {
        const r = (await res.json()) as { added: number; skippedExisting: number; skippedUnit: number };
        setMessage({ kind: "ok", text: labels.done.replace("{added}", String(r.added)).replace("{skipped}", String(r.skippedExisting + r.skippedUnit)) });
        router.refresh();
      } else {
        const body = (await res.json().catch(() => null)) as { error?: { details?: { reason?: string } } } | null;
        setMessage({ kind: "error", text: body?.error?.details?.reason === "IMPORT_RUNNING" ? labels.busy : labels.error });
      }
    } catch {
      setMessage({ kind: "error", text: labels.error });
    }
    setPending(false);
  }

  if (available <= 0) return null;
  return (
    <div className="flex flex-col gap-2">
      <div>
        <Button type="button" size="lg" variant="outline" className="h-11" disabled={pending} onClick={run}>
          {pending ? labels.running : labels.load}
        </Button>
      </div>
      {message && (
        <p role={message.kind === "error" ? "alert" : "status"} className={message.kind === "error" ? "text-sm text-pos-danger" : "text-sm text-pos-success"}>
          {message.text}
        </p>
      )}
    </div>
  );
}
