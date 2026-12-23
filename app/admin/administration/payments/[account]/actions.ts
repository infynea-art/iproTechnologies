"use server";

import { requireWorkspaceApproval } from "@/lib/administration-approval";
import { revalidatePath } from "next/cache";
import { readAdminSession } from "@/app/admin/session";
import { accountStatement, financeEntries } from "@/lib/workspace-finance";
import { accountLedgerRows,affectAccount,reconcileAccount, saveLedgerChange } from "@/lib/account-ledger";

function refresh() {
  revalidatePath("/admin");
  revalidatePath("/admin/transactions");
  revalidatePath("/admin/finance");
  revalidatePath("/admin/reports");
  revalidatePath("/admin/administration/payments");
  revalidatePath("/admin/administration/payments/[account]","page");
}

export async function postLedgerEntry(account:number,_: { error?:string;ok?:boolean },form:FormData) {
  const actor=await readAdminSession();
  if(!actor)return {error:"Sign in to continue."};
  const existing=accountLedgerRows().find((row)=>row.id===form.get("entry")&&affectAccount(row,account));
  if(actor.role==="Owner / Super Admin"&&existing?.status==="posted"&&form.get("intent")!=="duplicate") {
    const intent=form.get("intent");
    const kind=intent==="post"?"Payment Corrections":intent==="move-draft"?"Move to Draft":"Transaction Reversals";
    const approval=requireWorkspaceApproval(actor,kind,existing.amount,form,existing.description);
    if(approval)return {error:approval};
  }
  const error=saveLedgerChange(actor,account,form);
  if(error)return {error};
  refresh();
  return {ok:true};
}

export async function recordReconciliation(account:number,_: { error?:string;ok?:boolean },form:FormData) {
  const actor=await readAdminSession();
  if(!actor)return {error:"Sign in to continue."};
  if(!reconcileAccount(actor,account,form,(date)=>accountStatement(financeEntries(),account,"",date).balance))return {error:"Check the reconciliation date and verified balance."};
  refresh();
  return {ok:true};
}
