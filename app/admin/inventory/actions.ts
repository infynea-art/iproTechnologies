"use server";

import { requireWorkspaceApproval } from "@/lib/administration-approval";
import { revalidatePath } from "next/cache";
import { readAdminSession } from "../session";
import { archiveFaultyInventory,editInventory, postInventoryReturn } from "@/lib/workspace-inventory";

export async function saveInventoryEdit(_: {error?:string;saved?:boolean},form:FormData):Promise<{error?:string;saved?:boolean}> {
  const user=await readAdminSession();
  if(user?.role!=="Owner / Super Admin")return {error:"Workspace access required."};
  const approval=requireWorkspaceApproval(user,"Stock Adjustments",0,form,String(form.get("token")??"Inventory"));
  if(approval)return {error:approval};
  const error=editInventory(user,form);
  if(error)return {error};
  for(const path of ["/admin/reports","/admin/inventory","/admin/sales/new","/admin/service","/admin","/"]) revalidatePath(path);
  return {saved:true};
}

export async function saveInventoryReturn(_: {error?:string;saved?:boolean},form:FormData):Promise<{error?:string;saved?:boolean}> {
  const user=await readAdminSession();
  if(user?.role!=="Owner / Super Admin")return {error:"Workspace access required."};
  const error=postInventoryReturn(user,form);
  if(error)return {error};
  for(const path of ["/admin/reports","/admin/inventory","/admin/sales/new","/admin/service","/admin","/"]) revalidatePath(path);
  return {saved:true};
}


export async function deleteFaultyInventory(_: {error?:string;saved?:boolean},form:FormData):Promise<{error?:string;saved?:boolean}> {
  const user=await readAdminSession();
  if(user?.role!=="Owner / Super Admin")return {error:"Workspace access required."};
  const approval=requireWorkspaceApproval(user,"Stock Adjustments",0,form,String(form.get("token")??"Inventory"));
  if(approval)return {error:approval};
  const error=archiveFaultyInventory(user,form);
  if(error)return {error};
  revalidatePath("/admin/inventory");
  revalidatePath("/admin/reports");
  return {saved:true};
}
