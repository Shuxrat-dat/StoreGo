import { redirect } from "next/navigation";

// Принтер чеков переехал в раздел «Оборудование» (E1, D71): старые закладки ведут на новую страницу.
export default function OldPrinterPage() {
  redirect("/app/equipment/printer");
}
