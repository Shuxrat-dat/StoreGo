"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { Button } from "@/components/ui/button";
import { LOCALES, type Locale } from "@/lib/i18n/config";
import { setLocale } from "@/lib/i18n/actions";
import { useT } from "@/lib/i18n/client";
import type { MessageKey } from "@/lib/i18n/messages";

export function LanguageSwitcher() {
  const router = useRouter();
  const { locale, t } = useT();
  const [pending, startTransition] = useTransition();

  function select(next: Locale) {
    startTransition(async () => {
      await setLocale(next);
      router.refresh();
    });
  }

  return (
    <div role="group" aria-label={t("lang.label")} className="flex gap-1">
      {LOCALES.map((l) => (
        <Button
          key={l}
          type="button"
          size="sm"
          variant={l === locale ? "default" : "outline"}
          aria-pressed={l === locale}
          disabled={pending}
          onClick={() => select(l)}
        >
          {t(`lang.${l}` as MessageKey)}
        </Button>
      ))}
    </div>
  );
}
