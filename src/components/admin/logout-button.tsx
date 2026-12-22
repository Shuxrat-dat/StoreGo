"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { adminRequest } from "./admin-api";

export function AdminLogoutButton({ label }: { label: string }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);

  async function logout() {
    setPending(true);
    await adminRequest("POST", "auth/logout");
    router.replace("/admin/login");
    router.refresh();
  }

  return (
    <Button type="button" variant="outline" size="lg" onClick={logout} disabled={pending}>
      {label}
    </Button>
  );
}
