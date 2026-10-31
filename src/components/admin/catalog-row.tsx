"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { catalogRequest } from "./catalog-api";
import { CATALOG_UNITS, type CatalogLabels } from "./catalog-tools";

export type CatalogRowItem = {
  id: string;
  barcode: string;
  name: string;
  category: string;
  unitCode: string;
  status: string;
  source: string;
  hasImage: boolean;
  updatedAt: string;
};

const STATUS_STYLE: Record<string, string> = {
  APPROVED: "bg-green-100 text-green-800",
  PENDING: "bg-amber-100 text-amber-800",
  REJECTED: "bg-neutral-200 text-neutral-700",
};

const inputClass = "h-11 w-full min-w-0 rounded-lg border border-input bg-background px-3 text-base";

// Одна запись справочника: просмотр, правка полей и статуса, фото, удаление.
export function CatalogRow({ item, labels }: { item: CatalogRowItem; labels: CatalogLabels }) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState({ barcode: item.barcode, name: item.name, category: item.category, unitCode: item.unitCode, status: item.status });
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  async function run(call: () => ReturnType<typeof catalogRequest>, okText?: string, done?: () => void) {
    setPending(true);
    setMessage(null);
    const result = await call();
    setPending(false);
    if (result.ok) {
      if (okText) setMessage({ kind: "ok", text: okText });
      done?.();
      router.refresh();
      return;
    }
    setMessage({ kind: "error", text: labels.errors[result.errorKey] });
    if (result.errorKey === "unauth") router.replace("/admin/login");
  }

  const setStatus = (status: "APPROVED" | "REJECTED") => run(() => catalogRequest("PATCH", `/${item.id}`, { status }));
  const save = () => run(() => catalogRequest("PATCH", `/${item.id}`, draft), labels.saved, () => setEditing(false));
  const remove = () => {
    if (window.confirm(labels.delConfirm)) void run(() => catalogRequest("DELETE", `/${item.id}`));
  };
  const removePhoto = () => run(() => catalogRequest("DELETE", `/${item.id}/image`));
  function uploadPhoto() {
    const file = fileRef.current?.files?.[0];
    if (!file) return;
    const body = new FormData();
    body.append("file", file, file.name);
    void run(() => catalogRequest("PUT", `/${item.id}/image`, body), undefined, () => {
      if (fileRef.current) fileRef.current.value = "";
    });
  }

  const units = CATALOG_UNITS.includes(item.unitCode as (typeof CATALOG_UNITS)[number]) ? CATALOG_UNITS : [...CATALOG_UNITS, item.unitCode];

  return (
    <li className="flex flex-col gap-3 rounded-xl border p-4 sm:flex-row">
      <div className="flex h-24 w-24 shrink-0 items-center justify-center overflow-hidden rounded-lg border bg-neutral-50 text-center text-xs text-neutral-500">
        {item.hasImage ? (
          // eslint-disable-next-line @next/next/no-img-element -- фото отдаёт защищённый маршрут админки, оптимизатор next/image не нужен
          <img src={`/api/v1/admin/catalog/${item.id}/image?v=${encodeURIComponent(item.updatedAt)}`} alt={item.name} className="h-full w-full object-cover" />
        ) : (
          labels.photoNone
        )}
      </div>

      <div className="flex min-w-0 flex-1 flex-col gap-3">
        {editing ? (
          <div className="grid gap-2 sm:grid-cols-2">
            <input aria-label={labels.fields.barcode} value={draft.barcode} maxLength={32} onChange={(e) => setDraft({ ...draft, barcode: e.target.value })} className={inputClass} />
            <input aria-label={labels.fields.name} value={draft.name} maxLength={200} onChange={(e) => setDraft({ ...draft, name: e.target.value })} className={inputClass} />
            <input aria-label={labels.fields.category} value={draft.category} maxLength={100} onChange={(e) => setDraft({ ...draft, category: e.target.value })} className={inputClass} />
            <div className="flex gap-2">
              <select aria-label={labels.fields.unit} value={draft.unitCode} onChange={(e) => setDraft({ ...draft, unitCode: e.target.value })} className={inputClass}>
                {units.map((u) => (
                  <option key={u} value={u}>
                    {labels.units[u] ?? u}
                  </option>
                ))}
              </select>
              <select aria-label={labels.fields.status} value={draft.status} onChange={(e) => setDraft({ ...draft, status: e.target.value })} className={inputClass}>
                {Object.entries(labels.statuses).map(([value, text]) => (
                  <option key={value} value={value}>
                    {text}
                  </option>
                ))}
              </select>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="flex min-w-0 flex-col gap-1">
              <span className="break-words text-lg font-semibold">{item.name}</span>
              <span className="font-mono text-sm">{item.barcode}</span>
              <span className="text-sm text-neutral-500">
                {[item.category, labels.units[item.unitCode] ?? item.unitCode].filter(Boolean).join(" · ")}
              </span>
            </div>
            <div className="flex flex-col items-end gap-1">
              <span className={`rounded-full px-3 py-1 text-sm font-medium ${STATUS_STYLE[item.status] ?? ""}`}>{labels.statuses[item.status] ?? item.status}</span>
              {item.source === "STORE" && <span className="text-xs text-neutral-500">{labels.fromStore}</span>}
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          {editing ? (
            <>
              <Button type="button" size="lg" disabled={pending} onClick={save}>
                {labels.save}
              </Button>
              <Button type="button" size="lg" variant="outline" disabled={pending} onClick={() => setEditing(false)}>
                {labels.cancel}
              </Button>
            </>
          ) : (
            <>
              {item.status === "PENDING" && (
                <>
                  <Button type="button" size="lg" disabled={pending} onClick={() => setStatus("APPROVED")}>
                    {labels.approve}
                  </Button>
                  <Button type="button" size="lg" variant="outline" disabled={pending} onClick={() => setStatus("REJECTED")}>
                    {labels.reject}
                  </Button>
                </>
              )}
              <Button type="button" size="lg" variant="outline" disabled={pending} onClick={() => setEditing(true)}>
                {labels.edit}
              </Button>
            </>
          )}
          <label className="inline-flex">
            <span className="sr-only">{item.hasImage ? labels.photoReplace : labels.photoAdd}</span>
            <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" disabled={pending} onChange={uploadPhoto} className="max-w-56 text-sm" />
          </label>
          {item.hasImage && (
            <Button type="button" size="lg" variant="outline" disabled={pending} onClick={removePhoto}>
              {labels.photoRemove}
            </Button>
          )}
          <Button type="button" size="lg" variant="outline" disabled={pending} onClick={remove}>
            {labels.del}
          </Button>
        </div>
        {message && (
          <p role={message.kind === "error" ? "alert" : "status"} className={`text-sm ${message.kind === "error" ? "text-red-600" : "text-green-700"}`}>
            {message.text}
          </p>
        )}
      </div>
    </li>
  );
}
