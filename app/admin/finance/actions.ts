"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { readAdminSession } from "@/app/admin/session";
import { saveLedgerChange } from "@/lib/account-ledger";
import { saveFinanceEntry } from "@/lib/workspace-finance";

export async function postFinanceEntry(form:FormData) {
  const owner=await readAdminSession();
  if(!owner||owner.role!=="Owner / Super Admin")redirect("/admin/login");
  const action=String(form.get("kind")??"");
  const scope=String(form.get("location")??"");
  let saved=false;
  if(action==="closing")saved=saveFinanceEntry(owner.id,form);
  else if(action==="expense"||action==="transfer") {
    form.set("intent","post");
    form.set("location",String(form.get("transactionLocation")??""));
    form.set("category",action==="transfer"?"Account transfer":"Other expense");
    form.set("description",String(form.get("notes")??"").slice(0,160));
    saved=!saveLedgerChange(owner,Number(form.get("account")),form);
  }
  revalidatePath("/admin");
  revalidatePath("/admin/transactions");
  revalidatePath("/admin/finance");
  revalidatePath("/admin/reports");
  revalidatePath("/admin/administration/payments");
  revalidatePath("/admin/administration/payments/[account]","page");
  const query=new URLSearchParams({result:saved?"saved":"invalid",period:String(form.get("period")??""),location:scope});
  if(!saved&&["expense","transfer","closing"].includes(action))query.set("action",action);
  redirect("/admin/finance?"+query);
}
