"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useT } from "@/lib/i18n/client";
import type { MessageKey } from "@/lib/i18n/messages";

type ImportError = { row: number; code: string; message: string };
type Report = { created: number; updated: number; errors: ImportError[] };

export function ImportForm() {
  const router = useRouter();
  const { t } = useT();
  const [file, setFile] = useState<File | null>(null);
  const [report, setReport] = useState<Report>();
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setReport(undefined);
    if (!file) {
      setError(t("import.fileRequired"));
      return;
    }
    setError(undefined);
    setPending(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/v1/products/import", { method: "POST", body: form });
      if (res.ok) {
        setReport(await res.json());
        router.refresh();
      } else {
        const data = await res.json().catch(() => null);
        setError(t(data?.error?.code === "FORBIDDEN" ? "error.forbidden" : "error.validation"));
      }
    } catch {
      setError(t("error.network"));
    }
    setPending(false);
  }

  const reason = (e: ImportError) => {
    const key = `import.err.${e.code}` as MessageKey;
    return key in ERR_KEYS ? t(key) : e.message;
  };

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
      <div className="flex flex-col gap-2">
        <label htmlFor="file" className="text-base font-medium">
          {t("import.file")}
        </label>
        <input
          id="file"
          type="file"
          accept=".csv,.xlsx"
          disabled={pending}
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          className="block w-full text-base"
        />
      </div>
      {error && (
        <p role="alert" className="rounded-md bg-red-50 p-3 text-sm text-red-700">
          {error}
        </p>
      )}
      <Button type="submit" disabled={pending} className="h-12 text-base">
        {t("import.submit")}
      </Button>
      {report && (
        <section className="flex flex-col gap-3 rounded-lg border p-4" aria-live="polite">
          <p>{t("import.created", { count: report.created })}</p>
          <p>{t("import.updated", { count: report.updated })}</p>
          {report.errors.length === 0 ? (
            <p className="text-green-700">{t("import.allOk")}</p>
          ) : (
            <>
              <p className="font-medium text-red-700">{t("import.errors", { count: report.errors.length })}</p>
              <table className="w-full text-left text-sm">
                <thead>
                  <tr>
                    <th className="pr-3">{t("import.row")}</th>
                    <th>{t("import.reason")}</th>
                  </tr>
                </thead>
                <tbody>
                  {report.errors.map((e, i) => (
                    <tr key={i} className="border-t">
                      <td className="py-1 pr-3 align-top">{e.row}</td>
                      <td className="py-1">{reason(e)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </section>
      )}
    </form>
  );
}

const ERR_KEYS: Record<string, true> = {
  "import.err.name_invalid": true,
  "import.err.price_invalid": true,
  "import.err.barcode_invalid": true,
  "import.err.weighed_invalid": true,
  "import.err.unit_unknown": true,
  "import.err.weighed_unit": true,
  "import.err.min_stock_invalid": true,
  "import.err.min_stock_unit": true,
  "import.err.package_barcode": true,
  "import.err.save_failed": true,
};
