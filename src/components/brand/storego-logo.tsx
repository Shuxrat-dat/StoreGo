// Логотип StoreGo: синий скруглённый знак «пакет покупок со стрелкой вперёд» (магазин + go) и надпись.
// dark — вариант для тёмного фона (панель кабинета и кассы).

const GRADIENT_ID = "storego-mark-gradient";

export function StoreGoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 40 40" className={className} role="img" aria-label="StoreGo">
      <defs>
        <linearGradient id={GRADIENT_ID} x1="0" y1="0" x2="40" y2="40" gradientUnits="userSpaceOnUse">
          <stop stopColor="#4d8dff" />
          <stop offset="1" stopColor="#1c5fe8" />
        </linearGradient>
      </defs>
      <rect width="40" height="40" rx="11" fill={`url(#${GRADIENT_ID})`} />
      <path d="M16 15v-1.5a4 4 0 0 1 8 0V15" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" fill="none" />
      <path d="M12 15h16l-1.2 14a2 2 0 0 1-2 1.8H15.2a2 2 0 0 1-2-1.8L12 15Z" fill="#fff" />
      <path d="M17 23.2h6m-2.6-2.6 2.6 2.6-2.6 2.6" stroke="#1c5fe8" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </svg>
  );
}

export function StoreGoLogo({ dark = false, size = "md" }: { dark?: boolean; size?: "md" | "lg" }) {
  const big = size === "lg";
  return (
    <span className="inline-flex items-center gap-2.5">
      <StoreGoMark className={big ? "size-12 shrink-0" : "size-9 shrink-0"} />
      <span className={`${big ? "text-3xl" : "text-xl"} font-extrabold tracking-tight`}>
        <span className={dark ? "text-white" : "text-pos-ink"}>Store</span>
        <span className={dark ? "text-[#6ea8ff]" : "text-pos-primary"}>Go</span>
      </span>
    </span>
  );
}
