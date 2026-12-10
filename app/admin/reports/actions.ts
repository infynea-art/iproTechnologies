"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { readAdminSession } from "@/app/admin/session";
import { reportSelection } from "@/lib/report-catalog";
import { reportQuery } from "@/lib/reports/report-data";
import { finalizeStockSnapshot,saveReportView } from "@/lib/reports/saved";

export async function saveView(form:FormData) {
  const actor=await readAdminSession();
  if(actor?.role!=="Owner / Super Admin")redirect("/admin/login");
  const name=String(form.get("name")??"").trim();
  const settings=reportQuery(new URLSearchParams(String(form.get("view")??"")));
  delete settings.page;
  if(name&&name.length<=80&&reportSelection(settings.categoryId,settings.report).item)saveReportView(actor.id,name,settings);
  revalidatePath("/admin/reports");
  redirect("/admin/reports?"+new URLSearchParams(settings));
}

export async function finalizeSnapshot(form:FormData) {
  const actor=await readAdminSession();
  if(actor?.role!=="Owner / Super Admin")redirect("/admin/login");
  const id=finalizeStockSnapshot(actor.id,String(form.get("month")??""),String(form.get("location")??""),String(form.get("reason")??"").trim());
  revalidatePath("/admin/reports");
  redirect("/admin/reports?"+new URLSearchParams({categoryId:"inventory",report:"opening",...(id?{snapshot:id}:{result:"snapshot-invalid"})}));
}
