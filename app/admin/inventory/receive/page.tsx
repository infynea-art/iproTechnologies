import { redirect } from "next/navigation";

export default function LegacyReceiptPage() {
  redirect("/admin/stock/in");
}
