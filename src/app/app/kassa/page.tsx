import { redirect } from "next/navigation";
import { POS_HOME } from "@/lib/app-home";

// Старый адрес кассы (ярлыки, закладки): касса теперь отдельное приложение (D66).
export default function OldKassaPage() {
  redirect(POS_HOME);
}
