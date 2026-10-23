import { Bell, House, Package, Printer, Receipt, ShieldCheck, ShoppingCart, Tags, Users, Warehouse, type LucideIcon } from "lucide-react";
import type { NavKey } from "./nav";

export const NAV_ICONS: Record<NavKey, LucideIcon> = {
  home: House,
  kassa: ShoppingCart,
  receipts: Receipt,
  products: Package,
  catalog: Tags,
  stock: Warehouse,
  staff: Users,
  refunds: ShieldCheck,
  notifications: Bell,
  printer: Printer,
};
