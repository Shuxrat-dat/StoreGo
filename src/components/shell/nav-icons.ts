import { Bell, Coins, Contact, Crown, House, Package, Printer, Receipt, ShieldCheck, Tags, Users, Warehouse, type LucideIcon } from "lucide-react";
import type { NavKey } from "./nav";

export const NAV_ICONS: Record<NavKey, LucideIcon> = {
  home: House,
  receipts: Receipt,
  products: Package,
  catalog: Tags,
  stock: Warehouse,
  customers: Contact,
  loyalty: Coins,
  staff: Users,
  refunds: ShieldCheck,
  notifications: Bell,
  equipment: Printer,
  plan: Crown,
};
