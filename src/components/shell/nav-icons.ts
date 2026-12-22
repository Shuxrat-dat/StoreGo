import { Bell, Coins, Contact, Crown, House, Package, Printer, Receipt, ScrollText, ShieldCheck, Tags, TrendingUp, Users, Warehouse, type LucideIcon } from "lucide-react";
import type { NavKey } from "./nav";

export const NAV_ICONS: Record<NavKey, LucideIcon> = {
  home: House,
  receipts: Receipt,
  reports: TrendingUp,
  products: Package,
  catalog: Tags,
  stock: Warehouse,
  customers: Contact,
  loyalty: Coins,
  staff: Users,
  refunds: ShieldCheck,
  notifications: Bell,
  equipment: Printer,
  audit: ScrollText,
  plan: Crown,
};
