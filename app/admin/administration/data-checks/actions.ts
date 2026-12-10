"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { readAdminSession } from "../../session";
import { saveWorkspaceCheckRecord,workspaceRecordLink } from "@/lib/data-checks";

export async function correctDataCheck(form:FormData) {
  const actor=await readAdminSession();
  if(actor?.role!=="Owner / Super Admin")redirect("/admin");
  const key={batch:String(form.get("batch")??""),sheet:String(form.get("sheet")??""),row:Number(form.get("row"))};
  const saved=saveWorkspaceCheckRecord(actor,key,form);
  if(saved)for(const path of ["/admin","/admin/administration","/admin/sales","/admin/inventory","/admin/reports","/admin/transfers","/admin/administration/payments/[account]"])revalidatePath(path,"page");
  redirect(workspaceRecordLink(key)+"&result="+(saved?"saved":"invalid"));
}
