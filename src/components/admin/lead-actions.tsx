"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { adminRequest, type AdminErrorKey } from "./admin-api";

export type LeadActionLabels = {
  take: string;
  back: string;
  reject: string;
  reopen: string;
  note: string;
  saveNote: string;
  saved: string;
  errors: Record<AdminErrorKey, string>;
};

// Кнопки перехода статусов повторяют правила сервера (NEW <-> IN_PROGRESS, -> REJECTED, REJECTED -> NEW);
// окончательную проверку делает база. CONNECTED вручную не ставится.
const NEXT: Record<string, { to: "NEW" | "IN_PROGRESS" | "REJECTED"; label: "take" | "back" | "reject" | "reopen" }[]> = {
  NEW: [
    { to: "IN_PROGRESS", label: "take" },
    { to: "REJECTED", label: "reject" },
  ],
  IN_PROGRESS: [
    { to: "NEW", label: "back" },
    { to: "REJECTED", label: "reject" },
  ],
  REJECTED: [{ to: "NEW", label: "reopen" }],
  CONNECTED: [],
};

export function LeadActions({ id, status, adminNote, labels }: { id: string; status: string; adminNote: string; labels: LeadActionLabels }) {
  const router = useRouter();
  const [note, setNote] = useState(adminNote);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  async function send(body: { status?: string; note?: string }, okText?: string) {
    setPending(true);
    setMessage(null);
    const result = await adminRequest("PATCH", `leads/${id}`, body);
    setPending(false);
    if (result.ok) {
      if (okText) setMessage({ kind: "ok", text: okText });
      router.refresh();
      return;
    }
    setMessage({ kind: "error", text: labels.errors[result.errorKey] });
    if (result.errorKey === "unauth") router.replace("/admin/login");
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        {NEXT[status]?.map((a) => (
          <Button key={a.to} type="button" size="lg" variant={a.to === "REJECTED" ? "outline" : "default"} disabled={pending} onClick={() => send({ status: a.to })}>
            {labels[a.label]}
          </Button>
        ))}
      </div>
      <div className="flex flex-col gap-2">
        <label htmlFor={`note-${id}`} className="text-sm font-medium">
          {labels.note}
        </label>
        <textarea
          id={`note-${id}`}
          value={note}
          maxLength={2000}
          rows={2}
          disabled={pending}
          onChange={(e) => setNote(e.target.value)}
          className="w-full rounded-lg border border-input bg-background p-2 text-sm"
        />
        <div className="flex items-center gap-3">
          <Button type="button" size="lg" variant="outline" disabled={pending || note === adminNote} onClick={() => send({ note }, labels.saved)}>
            {labels.saveNote}
          </Button>
          {message && (
            <p role={message.kind === "error" ? "alert" : "status"} className={`text-sm ${message.kind === "error" ? "text-red-600" : "text-green-700"}`}>
              {message.text}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
