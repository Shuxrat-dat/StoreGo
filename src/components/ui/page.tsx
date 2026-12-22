import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

// Общие блоки внутренних страниц кабинета: одинаковые отступы, заголовок, карточки, пустые состояния и метки.
const WIDTH = { sm: "max-w-xl", md: "max-w-3xl", lg: "max-w-5xl" } as const;

export function PageBody({ width = "lg", children }: { width?: keyof typeof WIDTH; children: ReactNode }) {
  return <div className={`mx-auto flex w-full ${WIDTH[width]} flex-1 flex-col gap-6 p-5 sm:p-8`}>{children}</div>;
}

export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: ReactNode }) {
  return (
    <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0">
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{title}</h1>
        {description && <p className="mt-1 max-w-2xl text-sm text-pos-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </header>
  );
}

export function Card({
  title,
  description,
  actions,
  children,
  className = "",
}: {
  title?: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`rounded-2xl border border-pos-line bg-white p-5 shadow-pos-card ${className}`}>
      {(title || actions) && (
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            {title && <h2 className="text-lg font-bold">{title}</h2>}
            {description && <p className="mt-0.5 text-sm text-pos-muted">{description}</p>}
          </div>
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

export function EmptyState({ icon: Icon, title, hint }: { icon: LucideIcon; title: string; hint?: string }) {
  return (
    <div className="flex flex-col items-center gap-2 py-8 text-center">
      <span className="flex size-12 items-center justify-center rounded-full bg-pos-primary-soft text-pos-primary">
        <Icon className="size-6" aria-hidden />
      </span>
      <p className="font-semibold">{title}</p>
      {hint && <p className="max-w-sm text-sm text-pos-muted">{hint}</p>}
    </div>
  );
}

const TONES = {
  neutral: "bg-pos-tint text-pos-muted",
  info: "bg-pos-primary-soft text-pos-primary",
  success: "bg-pos-success-soft text-pos-success",
  warning: "bg-pos-warning-soft text-pos-warning",
  danger: "bg-pos-danger-soft text-pos-danger",
} as const;

export function Badge({ tone = "neutral", children }: { tone?: keyof typeof TONES; children: ReactNode }) {
  return <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${TONES[tone]}`}>{children}</span>;
}
