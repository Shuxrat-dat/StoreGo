import type { ReactNode } from "react";
import { StoreGoLogo } from "@/components/brand/storego-logo";

// Карточка входа и регистрации: логотип сверху, форма в белой карточке на светлом фоне.
export function AuthShell({ tagline, children }: { tagline: string; children: ReactNode }) {
  return (
    <div className="flex flex-1 items-center justify-center bg-pos-canvas px-4 py-10">
      <div className="w-full max-w-md">
        <div className="mb-6 flex flex-col items-center gap-2 text-center">
          <StoreGoLogo size="lg" />
          <p className="text-sm text-pos-muted">{tagline}</p>
        </div>
        <div className="rounded-2xl border border-pos-line bg-white p-6 shadow-pos-card sm:p-8">{children}</div>
      </div>
    </div>
  );
}
