"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { ProductThumb } from "@/components/kassa/product-thumb";
import { Button } from "@/components/ui/button";
import { useT } from "@/lib/i18n/client";
import type { MessageKey } from "@/lib/i18n/messages";

// Блок «Фото» в карточке товара (T28): загрузить, заменить, удалить. Обработка и проверки — на сервере (image-service.ts).
const REASONS = ["too_large", "type", "heic", "unreadable", "empty"] as const;

export function ProductPhoto({ productId, name, imageUrl }: { productId: string; name: string; imageUrl: string | null }) {
  const router = useRouter();
  const { t } = useT();
  const input = useRef<HTMLInputElement>(null);
  const [url, setUrl] = useState(imageUrl);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  async function send(method: "PUT" | "DELETE", body?: FormData) {
    setPending(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/products/${productId}/image`, { method, body });
      const data = await res.json().catch(() => null);
      if (res.ok) {
        setUrl(data?.imageUrl ?? null);
        setConfirmDelete(false);
        router.refresh();
      } else {
        const reason = data?.error?.details?.reason;
        const code = data?.error?.code;
        const key: MessageKey = REASONS.includes(reason)
          ? (`product.photoErr.${reason}` as MessageKey)
          : code === "FORBIDDEN"
            ? "error.forbidden"
            : code === "NOT_FOUND"
              ? "error.notFound"
              : "error.unknown";
        setError(t(key));
      }
    } catch {
      setError(t("error.network"));
    }
    setPending(false);
  }

  function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const form = new FormData();
    form.append("file", file);
    void send("PUT", form);
  }

  return (
    <section className="flex flex-col gap-3" aria-labelledby="product-photo-title">
      <h2 id="product-photo-title" className="text-base font-medium">
        {t("product.photo")}
      </h2>
      <div className="flex flex-wrap items-start gap-4">
        <ProductThumb key={url ?? "none"} name={name} src={url} sizes="160px" className="size-40 rounded-xl" letterClass="text-5xl" />
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          {!url && <p className="text-sm text-pos-muted">{t("product.photoNone")}</p>}
          <p className="text-sm text-pos-muted">{t("product.photoHint")}</p>
          <input
            ref={input}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="hidden"
            onChange={onFile}
            aria-label={t(url ? "product.photoReplace" : "product.photoUpload")}
          />
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="lg" variant="outline" disabled={pending} onClick={() => input.current?.click()}>
              {pending ? t("product.photoUploading") : t(url ? "product.photoReplace" : "product.photoUpload")}
            </Button>
            {url && !confirmDelete && (
              <Button type="button" size="lg" variant="outline" disabled={pending} onClick={() => setConfirmDelete(true)}>
                {t("product.photoDelete")}
              </Button>
            )}
          </div>
        </div>
      </div>
      {url && confirmDelete && (
        <div role="alertdialog" aria-labelledby="photo-delete-confirm" className="flex flex-col gap-3 rounded-md border border-amber-300 bg-amber-50 p-3">
          <p id="photo-delete-confirm" className="text-base text-amber-900">
            {t("product.photoDeleteConfirm")}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="lg" variant="destructive" disabled={pending} onClick={() => void send("DELETE")}>
              {t("product.photoDeleteYes")}
            </Button>
            <Button type="button" size="lg" variant="outline" disabled={pending} onClick={() => setConfirmDelete(false)}>
              {t("product.photoCancel")}
            </Button>
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="rounded-md bg-red-50 p-3 text-sm text-red-700">
          {error}
        </p>
      )}
    </section>
  );
}
