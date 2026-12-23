"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { readAdminSession } from "../session";
import { auditPath,auditUrl,completePhysicalAudit,savePhysicalCheck,startPhysicalAudit } from "@/lib/physical-audit";

export async function openAudit(_: {error?:string},form:FormData):Promise<{error?:string}> {
  const actor=await readAdminSession();
  if(!actor)redirect("/admin/login");
  const result=startPhysicalAudit(actor,String(form.get("date")??""),String(form.get("location")??""));
  if("error" in result)return result;
  revalidatePath(auditPath);
  redirect(auditUrl(result.id));
}

export async function saveAuditRow(id:number,token:string,_: {error?:string;saved?:boolean},form:FormData):Promise<{error?:string;saved?:boolean}> {
  const actor=await readAdminSession();
  if(!actor)return {error:"Sign in to continue."};
  const error=savePhysicalCheck(actor,id,token,form);
  if(error)return {error};
  revalidatePath(auditPath);
  if(form.get("correction")==="yes")for(const path of ["/admin","/admin/transactions","/admin/inventory","/admin/service","/admin/transfers","/admin/reports","/admin/sales/new","/"]) {
    revalidatePath(path);
  }
  return {saved:true};
}

export async function finishAudit(id:number):Promise<{error?:string}> {
  const actor=await readAdminSession();
  if(!actor)return {error:"Sign in to continue."};
  const error=completePhysicalAudit(actor,id);
  if(error)return {error};
  revalidatePath(auditPath);
  redirect(auditUrl(id));
}
