"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/page";
import type { Locale } from "@/lib/i18n/config";
import { staffTranslate, type StaffKey } from "@/lib/i18n/staff-messages";

export type StaffRow = {
  id: string;
  login: string;
  fullName: string;
  role: "OWNER" | "ADMIN" | "CASHIER" | "STOREKEEPER";
  isActive: boolean;
  self: boolean;
  manageable: boolean;
};
type Role = "ADMIN" | "CASHIER" | "STOREKEEPER";
type Message = { ok: boolean; text: string };

const selectCls =
  "h-10 w-full rounded-lg border border-input bg-background px-2.5 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

export function StaffPanel({
  locale,
  rows,
  creatableRoles,
  canChangeRole,
}: {
  locale: Locale;
  rows: StaffRow[];
  creatableRoles: Role[];
  canChangeRole: boolean;
}) {
  const router = useRouter();
  const t = (key: StaffKey, vars?: Record<string, string | number>) => staffTranslate(locale, key, vars);
  const [name, setName] = useState("");
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<Role>(creatableRoles.includes("CASHIER") ? "CASHIER" : creatableRoles[0]);
  const [resetId, setResetId] = useState<string | null>(null);
  const [resetPassword, setResetPassword] = useState("");
  const [message, setMessage] = useState<Message | null>(null);
  const [pending, setPending] = useState(false);

  function errorText(status: number, code: string | undefined, text: string, reason?: string): string {
    if (code === "CONFLICT" && reason === "PLAN_LIMIT") return t("error.planLimit");
    if (code === "CONFLICT") return t("error.taken");
    if (code === "FORBIDDEN") return t("error.forbidden");
    if (code === "NOT_FOUND") return t("error.notFound");
    if (code === "VALIDATION_ERROR") {
      if (text.includes("Login must")) return t("error.login");
      if (text.includes("Password must")) return t("error.password");
      if (text.includes("Full name")) return t("error.name");
      return t("error.validation");
    }
    return status >= 500 ? t("error.generic") : t("error.validation");
  }

  async function send(method: "POST" | "PATCH", path: string, body: unknown, okText: string): Promise<boolean> {
    setPending(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/v1/${path}`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      if (res.ok) {
        setMessage({ ok: true, text: okText });
        router.refresh();
        setPending(false);
        return true;
      }
      const data = await res.json().catch(() => null);
      setMessage({ ok: false, text: errorText(res.status, data?.error?.code, String(data?.error?.message ?? ""), data?.error?.details?.reason) });
    } catch {
      setMessage({ ok: false, text: t("error.network") });
    }
    setPending(false);
    return false;
  }

  async function create(e: React.FormEvent) {
    e.preventDefault();
    const ok = await send("POST", "users", { fullName: name, login, password, role }, t("done.created", { name: name.trim() }));
    if (ok) {
      setName("");
      setLogin("");
      setPassword("");
    }
  }

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,360px)_1fr]">
      <form onSubmit={create} noValidate className="flex flex-col gap-3 rounded-2xl border border-pos-line bg-white p-5 shadow-pos-card">
        <h2 className="text-xl font-semibold">{t("new.title")}</h2>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="staff-name">{t("field.name")}</Label>
          <Input id="staff-name" value={name} disabled={pending} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="staff-login">{t("field.login")}</Label>
          <Input id="staff-login" value={login} autoComplete="off" disabled={pending} onChange={(e) => setLogin(e.target.value)} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="staff-password">{t("field.password")}</Label>
          <Input id="staff-password" type="password" value={password} autoComplete="new-password" disabled={pending} onChange={(e) => setPassword(e.target.value)} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="staff-role">{t("field.role")}</Label>
          <select id="staff-role" value={role} disabled={pending} onChange={(e) => setRole(e.target.value as Role)} className={selectCls}>
            {creatableRoles.map((r) => (
              <option key={r} value={r}>
                {t(`role.${r}`)}
              </option>
            ))}
          </select>
        </div>
        <Button type="submit" size="lg" disabled={pending} className="self-start">
          {t("create")}
        </Button>
      </form>

      <div className="flex min-w-0 flex-col gap-4">
      {message && (
        <p role={message.ok ? "status" : "alert"} className={message.ok ? "text-green-700" : "text-red-600"}>
          {message.text}
        </p>
      )}

      {rows.length === 0 ? (
        <p className="text-neutral-500">{t("empty")}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {rows.map((r) => (
            <li key={r.id} className="flex flex-col gap-3 rounded-2xl border border-pos-line bg-white p-4 shadow-pos-card">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span>
                  <span className="block font-medium">
                    {r.fullName}
                    {r.self && <span className="ml-2 text-sm font-normal text-neutral-500">({t("self")})</span>}
                  </span>
                  <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    <Badge tone="info">{t(`role.${r.role}`)}</Badge>
                    <Badge tone={r.isActive ? "success" : "neutral"}>{r.isActive ? t("status.active") : t("status.inactive")}</Badge>
                    <span className="text-sm text-pos-muted">{r.login}</span>
                  </span>
                </span>
                {r.manageable && (
                  <span className="flex flex-wrap items-center gap-2">
                    {canChangeRole && (
                      <select
                        aria-label={t("field.role")}
                        value={r.role}
                        disabled={pending}
                        onChange={(e) => send("PATCH", `users/${r.id}`, { role: e.target.value }, t("done.updated"))}
                        className="h-9 rounded-lg border border-input bg-background px-2"
                      >
                        {(["ADMIN", "CASHIER", "STOREKEEPER"] as const).map((x) => (
                          <option key={x} value={x}>
                            {t(`role.${x}`)}
                          </option>
                        ))}
                      </select>
                    )}
                    <Button type="button" size="lg" variant="outline" disabled={pending} onClick={() => { setResetId(resetId === r.id ? null : r.id); setResetPassword(""); }}>
                      {t("action.reset")}
                    </Button>
                    <Button
                      type="button"
                      size="lg"
                      variant={r.isActive ? "outline" : "default"}
                      disabled={pending}
                      onClick={() => send("PATCH", `users/${r.id}`, { isActive: !r.isActive }, t("done.updated"))}
                    >
                      {r.isActive ? t("action.disable") : t("action.enable")}
                    </Button>
                  </span>
                )}
              </div>
              {resetId === r.id && (
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    type="password"
                    autoComplete="new-password"
                    aria-label={t("reset.placeholder")}
                    placeholder={t("reset.placeholder")}
                    value={resetPassword}
                    disabled={pending}
                    onChange={(e) => setResetPassword(e.target.value)}
                    className="w-56"
                  />
                  <Button
                    type="button"
                    size="lg"
                    disabled={pending}
                    onClick={async () => {
                      if (await send("PATCH", `users/${r.id}`, { password: resetPassword }, t("done.password"))) {
                        setResetId(null);
                        setResetPassword("");
                      }
                    }}
                  >
                    {t("action.save")}
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      </div>
    </div>
  );
}
