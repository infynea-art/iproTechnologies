"use server";

import { capturePriceListChanges } from "@/lib/price-list";

import { requireWorkspaceApproval } from "@/lib/administration-approval";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { readAdminSession } from "../session";
import { canStartWorkspaceOperation } from "@/lib/workspace-policy.mjs";
import { componentCommand, reverseComponentMove } from "@/lib/workspace-components";

export type ComponentResult = {
  error?: string; saved?: "draft"|"posted"; id?:string;
  preview?: {entries:{product:string;bucket:string;delta:number}[];units:{token:string;field:string;before:string;after:string}[];version:string;date:string;quantity:number;reason:string};
};

function refresh() {
  capturePriceListChanges();
  revalidatePath("/admin/price-list");
  for (const path of ["/admin","/admin/transactions","/admin/reports","/admin/components","/admin/inventory","/admin/sales/new","/admin/replacements","/admin/transfers/new","/admin/service","/admin/customers","/"]) revalidatePath(path);
}

export async function saveComponentMovement(_:ComponentResult,form:FormData):Promise<ComponentResult> {
  const actor=await readAdminSession();
  if(!actor||!canStartWorkspaceOperation(actor,"Components"))return {error:"Component movement access is required."};
  if(form.get("intent")==="confirm"&&form.get("movement")==="dispose") {
    const approval=requireWorkspaceApproval(actor,"Component Disposal",0,form,String(form.get("product")??""));
    if(approval)return {error:approval};
  }
  try {
    const result=componentCommand(actor,form);
    if (result.saved) refresh();
    return result;
  } catch(error) {
    return {error:error instanceof Error?error.message:"The movement could not be recorded."};
  }
}

export async function reverseComponentMovement(_:ComponentResult,form:FormData):Promise<ComponentResult> {
  const actor=await readAdminSession();
  if(actor?.role!=="Owner / Super Admin")return {error:"Owner access is required."};
  const approval=requireWorkspaceApproval(actor,form.get("mode")==="draft"?"Move to Draft":"Transaction Reversals",0,form,String(form.get("id")??""));
  if(approval)return {error:approval};
  let draft: string|undefined;
  try {
    draft=reverseComponentMove(actor,String(form.get("id")??""),String(form.get("reason")??""),form.get("mode")==="draft");
  } catch(error) {
    return {error:error instanceof Error?error.message:"The movement could not be reversed."};
  }
  refresh();
  if(draft)redirect(`/admin/components?view=new&draft=${encodeURIComponent(draft)}`);
  return {saved:"posted"};
}
