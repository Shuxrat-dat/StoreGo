"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { catalogRequest, TEMPLATE_CSV, type CatalogErrorKey } from "./catalog-api";

export type CatalogLabels = {
  errors: Record<CatalogErrorKey, string>;
  fields: { barcode: string; name: string; category: string; unit: string; status: string };
  units: Record<string, string>;
  statuses: Record<string, string>;
  addTitle: string;
  addSubmit: string;
  added: string;
  importTitle: string;
  importHint: string;
  importSubmit: string;
  importTemplate: string;
  importResult: string;
  importRow: string;
  importErrors: Record<string, string>;
  edit: string;
  cancel: string;
  save: string;
  saved: string;
  del: string;
  delConfirm: string;
  approve: string;
  reject: string;
  fromStore: string;
  photoAdd: string;
  photoReplace: string;
  photoRemove: string;
  photoNone: string;
};

export const CATALOG_UNITS = ["pcs", "kg", "l"] as const;

export const fill = (template: string, vars: Record<string, string | number>) => template.replace(/\{(\w+)\}/g, (_, k: string) => (k in vars ? String(vars[k]) : `{${k}}`));

const inputClass = "h-12 w-full min-w-0 rounded-lg border border-input bg-background px-3 text-base";

function downloadTemplate() {
  const url = URL.createObjectURL(new Blob([TEMPLATE_CSV], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "catalog-template.csv";
  a.click();
  URL.revokeObjectURL(url);
}

type ImportOutcome = { total: number; created: number; updated: number; errors: { row: number; message: string }[] };

// Форма добавления записи и загрузка файла. Всё, что решает сервер (права, уникальность штрихкода), проверяется там же.
export function CatalogTools({ labels }: { labels: CatalogLabels }) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [form, setForm] = useState({ barcode: "", name: "", category: "", unitCode: "pcs" });
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [outcome, setOutcome] = useState<ImportOutcome | null>(null);
  const [importMessage, setImportMessage] = useState<string | null>(null);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setPending(true);
    setMessage(null);
    const result = await catalogRequest("POST", "", form);
    setPending(false);
    if (result.ok) {
      setForm({ barcode: "", name: "", category: "", unitCode: form.unitCode });
      setMessage({ kind: "ok", text: labels.added });
      router.refresh();
      return;
    }
    setMessage({ kind: "error", text: labels.errors[result.errorKey] });
    if (result.errorKey === "unauth") router.replace("/admin/login");
  }

  async function upload(e: React.FormEvent) {
    e.preventDefault();
    const file = fileRef.current?.files?.[0];
    if (!file) return;
    setPending(true);
    setOutcome(null);
    setImportMessage(null);
    const body = new FormData();
    body.append("file", file, file.name);
    const result = await catalogRequest<ImportOutcome>("POST", "/import", body);
    setPending(false);
    if (result.ok) {
      setOutcome(result.data);
      if (fileRef.current) fileRef.current.value = "";
      router.refresh();
      return;
    }
    setImportMessage(labels.errors[result.errorKey]);
    if (result.errorKey === "unauth") router.replace("/admin/login");
  }

  return (
    <div className="grid gap-4 md:grid-cols-2">
      <form onSubmit={add} className="flex flex-col gap-3 rounded-xl border p-4">
        <h2 className="text-lg font-semibold">{labels.addTitle}</h2>
        <input aria-label={labels.fields.barcode} placeholder={labels.fields.barcode} required minLength={4} maxLength={32} inputMode="numeric" value={form.barcode} onChange={(e) => setForm({ ...form, barcode: e.target.value })} className={inputClass} />
        <input aria-label={labels.fields.name} placeholder={labels.fields.name} required maxLength={200} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={inputClass} />
        <div className="flex gap-2">
          <input aria-label={labels.fields.category} placeholder={labels.fields.category} maxLength={100} value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className={inputClass} />
          <select aria-label={labels.fields.unit} value={form.unitCode} onChange={(e) => setForm({ ...form, unitCode: e.target.value })} className={`${inputClass} w-28`}>
            {CATALOG_UNITS.map((u) => (
              <option key={u} value={u}>
                {labels.units[u]}
              </option>
            ))}
          </select>
        </div>
        <div className="flex items-center gap-3">
          <Button type="submit" size="lg" disabled={pending}>
            {labels.addSubmit}
          </Button>
          {message && (
            <p role={message.kind === "error" ? "alert" : "status"} className={`text-sm ${message.kind === "error" ? "text-red-600" : "text-green-700"}`}>
              {message.text}
            </p>
          )}
        </div>
      </form>

      <form onSubmit={upload} className="flex flex-col gap-3 rounded-xl border p-4">
        <h2 className="text-lg font-semibold">{labels.importTitle}</h2>
        <p className="text-sm text-neutral-500">{labels.importHint}</p>
        <input ref={fileRef} type="file" accept=".csv,.xlsx" required aria-label={labels.importTitle} className="text-sm" />
        <div className="flex flex-wrap gap-2">
          <Button type="submit" size="lg" variant="outline" disabled={pending}>
            {labels.importSubmit}
          </Button>
          <Button type="button" size="lg" variant="ghost" onClick={downloadTemplate}>
            {labels.importTemplate}
          </Button>
        </div>
        {importMessage && (
          <p role="alert" className="text-sm text-red-600">
            {importMessage}
          </p>
        )}
        {outcome && (
          <div role="status" className="text-sm">
            <p>{fill(labels.importResult, { total: outcome.total, created: outcome.created, updated: outcome.updated, errors: outcome.errors.length })}</p>
            {outcome.errors.length > 0 && (
              <ul className="mt-1 max-h-32 list-disc overflow-auto pl-5 text-red-600">
                {outcome.errors.slice(0, 50).map((er) => (
                  <li key={er.row}>{fill(labels.importRow, { row: er.row, message: labels.importErrors[er.message] ?? er.message })}</li>
                ))}
              </ul>
            )}
          </div>
        )}
      </form>
    </div>
  );
}
