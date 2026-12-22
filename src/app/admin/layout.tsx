import type { Metadata } from "next";

// Служебные страницы: не индексируются поисковиками.
export const metadata: Metadata = {
  title: "StoreGo Admin",
  robots: { index: false, follow: false },
};

export default function AdminLayout({ children }: LayoutProps<"/admin">) {
  return <div className="flex w-full flex-1 flex-col">{children}</div>;
}
