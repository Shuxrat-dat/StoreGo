"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge, Card } from "@/components/ui/page";
import type { Locale } from "@/lib/i18n/config";
import { reportsTranslate, type ReportsKey } from "@/lib/i18n/reports-messages";

// Переключатель для владельца: видит ли администратор себестоимость и прибыль (D19, D80). Сервер проверяет роль ещё раз.
export function ProfitSetting({ locale, enabled }: { locale: Locale; enabled: boolean }) {
  const router = useRouter();
  const t = (key: ReportsKey, vars?: Record<string, string | number>) => reportsTranslate(locale, key, vars);
  const [value, setValue] = useState(enabled);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  async function toggle() {
    setPending(true);
    setFailed(false);
    try {
      const res = await fetch("/api/v1/reports/profit-settings", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ adminProfitEnabled: !value }),
      });
      if (res.ok) {
        setValue(((await res.json()) as { adminProfitEnabled: boolean }).adminProfitEnabled);
        router.refresh();
      } else {
        setFailed(true);
      }
    } catch {
      setFailed(true);
    }
    setPending(false);
  }

  return (
    <Card title={t("settings.title")} description={t("settings.intro")}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Badge tone={value ? "success" : "neutral"}>{value ? t("settings.on") : t("settings.off")}</Badge>
        <Button type="button" size="lg" variant={value ? "outline" : "default"} disabled={pending} onClick={toggle}>
          {value ? t("settings.disable") : t("settings.enable")}
        </Button>
      </div>
      {failed && (
        <p role="alert" className="mt-3 text-sm text-red-600">
          {t("settings.error")}
        </p>
      )}
    </Card>
  );
}
