"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useT } from "@/lib/i18n/client";
import { postAuth } from "./api";

export function LogoutButton() {
  const router = useRouter();
  const { t } = useT();
  const [pending, setPending] = useState(false);

  async function onClick() {
    setPending(true);
    await postAuth("logout", {});
    router.replace("/login");
    router.refresh();
  }

  return (
    <Button variant="outline" onClick={onClick} disabled={pending} className="h-12 text-base">
      {t("auth.logout")}
    </Button>
  );
}
