"use server";

import { revalidatePath } from "next/cache";
import { readAdminSession } from "./session";
import { deleteOperationDraft } from "@/lib/operation-drafts";
import { staffDb } from "@/lib/staff-db.mjs";
import { hasWorkspacePermission,policyTable } from "@/lib/workspace-policy.mjs";
import { validDraftId } from "@/lib/stock-drafts.mjs";

export async function deleteSavedDraft(scope:string,request:string) {
  if(typeof scope!=="string"||typeof request!=="string")return {error:"This draft is unavailable."};
  const actor=await readAdminSession();
  const family=scope.split(":")[0];
  const isSale=scope==="sale";
  const permissionModule=isSale?"Sales":family==="move"?"Stock Operations":
    family==="service-intake"||family==="service-work"?"Service & QC":undefined;
  if(!actor||!permissionModule||!hasWorkspacePermission(actor,permissionModule,"Delete Draft"))
    return {error:"Draft deletion access is required."};
  if(scope.length>200||!validDraftId(request)&&!/^SVC-[0-9A-F]{20}$/.test(request))
    return {error:"This draft is unavailable."};
  const removed=isSale?
    policyTable("workspace_sale_drafts")&&Boolean(staffDb().prepare(
      "DELETE FROM workspace_sale_drafts WHERE owner_id=? AND id=?"
    ).run(actor.id,request).changes):deleteOperationDraft(actor.id,scope,request);
  const path=isSale?"/admin/sales/new":family==="move"?"/admin/transfers/new":"/admin/service";
  revalidatePath(path);
  return removed?{deleted:true}:{error:"This draft is already gone or has changed."};
}
