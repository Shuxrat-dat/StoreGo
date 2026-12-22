"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { adminRequest, type AdminErrorKey } from "./admin-api";

export type TenantPlanLabels = {
  save: string;
  saved: string;
  confirmDowngrade: string;
  plans: Record<string, string>;
  errors: Record<AdminErrorKey, string>;
};

const RANK: Record<string, number> = { START: 0, BUSINESS: 1, PRO: 2 };

// Выбор тарифа организации. Понижение просит подтверждения: созданные сотрудники и кассы остаются (D74), но новых не создать.
export function TenantPlan({ id, plan, labels }: { id: string; plan: string; labels: TenantPlanLabels }) {
  const router = useRouter();
  const [value, setValue] = useState(plan);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  async function save() {
    if (RANK[value] < RANK[plan] && !window.confirm(labels.confirmDowngrade)) return;
    setPending(true);
    setMessage(null);
    const result = await adminRequest("PATCH", `tenants/${id}`, { plan: value });
    setPending(false);
    if (result.ok) {
      setMessage({ kind: "ok", text: labels.saved });
      router.refresh();
      return;
    }
    setMessage({ kind: "error", text: labels.errors[result.errorKey] });
    if (result.errorKey === "unauth") router.replace("/admin/login");
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label={labels.save}
          value={value}
          disabled={pending}
          onChange={(e) => setValue(e.target.value)}
          className="h-12 min-w-0 rounded-lg border border-input bg-background px-3 text-base"
        >
          {Object.entries(labels.plans).map(([key, text]) => (
            <option key={key} value={key}>
              {text}
            </option>
          ))}
        </select>
        <Button type="button" size="lg" disabled={pending || value === plan} onClick={save}>
          {labels.save}
        </Button>
      </div>
      {message && (
        <p role={message.kind === "error" ? "alert" : "status"} className={`text-sm ${message.kind === "error" ? "text-red-600" : "text-green-700"}`}>
          {message.text}
        </p>
      )}
    </div>
  );
}
