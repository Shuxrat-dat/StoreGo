import Link from "next/link";
import { AlertCircle, ArrowLeft } from "lucide-react";
import { StoreGoLogo } from "@/components/brand/storego-logo";
import { buttonVariants } from "@/components/ui/button";

type Props = {
  storeName: string;
  isOwnerOrAdmin: boolean;
};

export function SubscriptionBlockedScreen({ storeName, isOwnerOrAdmin }: Props) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-neutral-50 px-4 py-12 text-center dark:bg-neutral-950">
      <div className="w-full max-w-md rounded-2xl border border-neutral-200 bg-white p-8 shadow-sm dark:border-neutral-800 dark:bg-neutral-900">
        <div className="mb-6 flex justify-center">
          <StoreGoLogo />
        </div>

        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-red-100 text-red-600 dark:bg-red-950/50 dark:text-red-400">
          <AlertCircle className="h-8 w-8" />
        </div>

        <h1 className="mb-2 text-xl font-bold tracking-tight text-neutral-900 dark:text-neutral-100">
          Подписка приостановлена
        </h1>

        <p className="mb-1 text-sm font-medium text-neutral-600 dark:text-neutral-400">
          Магазин: <span className="font-semibold text-neutral-900 dark:text-neutral-100">{storeName}</span>
        </p>

        <p className="mb-6 text-sm text-neutral-500 dark:text-neutral-400">
          Срок действия подписки или пробного периода истёк. Работа кассы временно заблокирована.
          Все данные и товары в полной безопасности.
        </p>

        <div className="flex flex-col gap-3">
          {isOwnerOrAdmin ? (
            <Link href="/app" className={buttonVariants({ variant: "default", size: "lg" })}>
              <ArrowLeft className="mr-2 h-4 w-4" /> Перейти в панель управления
            </Link>
          ) : (
            <div className="rounded-lg bg-neutral-100 p-3 text-xs text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300">
              Пожалуйста, обратитесь к владельцу магазина для продления подписки.
            </div>
          )}

          <a
            href="https://t.me/storego_support"
            target="_blank"
            rel="noopener noreferrer"
            className={buttonVariants({ variant: "outline", size: "lg" })}
          >
            Связаться с поддержкой
          </a>
        </div>
      </div>
    </div>
  );
}
