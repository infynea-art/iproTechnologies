"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { savePriceListRow } from "@/lib/price-list";
import { readAdminSession } from "../session";

export async function saveRow(_:string,form:FormData) {
  const actor = await readAdminSession();
  if (actor?.role!=="Owner / Super Admin") return "Workspace access required.";
  const error = savePriceListRow(actor,form);
  if (error) return error;
  const location = String(form.get("location") ?? "");
  revalidatePath("/admin/price-list");
  redirect("/admin/price-list?"+new URLSearchParams({...(location ? {location} : {}),edit:"1",saved:"1"}));
}
