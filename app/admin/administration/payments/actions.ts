"use server";

import { assignLedgerAccess,ownsWorkspace } from "@/lib/payment-ledger-access";
import { readAdminSession } from "../../session";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { saveSalePaymentAccount, setSalePaymentAccountActive } from "@/lib/workspace-sales.mjs";

export async function savePaymentAccount(form: FormData) {
  const token = (await cookies()).get("ipro_workspace")?.value ?? "";
  const saved = saveSalePaymentAccount(token, form);
  if (saved) {
    revalidatePath("/admin/sales/new");
    revalidatePath("/admin/finance");
    revalidatePath("/admin/reports");
    revalidatePath("/admin/administration/payments");
    revalidatePath("/admin/sales/[reference]", "page");
  }
  redirect(`/admin/administration/payments?result=${saved ? (form.has("id") ? "updated" : "saved") : "invalid"}${form.get("module")==="finance"?"&module=finance":""}`);
}


export async function changePaymentAccountStatus(form:FormData) {
  const token=(await cookies()).get("ipro_workspace")?.value??"";
  const id=Number(form.get("id"));
  const saved=Number.isSafeInteger(id)&&setSalePaymentAccountActive(token,id,form.get("active")==="yes");
  if(saved) {
    revalidatePath("/admin/administration/payments");
    revalidatePath("/admin/finance");
    revalidatePath("/admin/reports");
    revalidatePath("/admin/sales/new");
    revalidatePath("/admin/sales/[reference]","page");
    revalidatePath("/admin/service");
    revalidatePath("/admin/replacements");
  }
  redirect(`/admin/administration/payments?result=${saved?"updated":"invalid"}`);
}


export async function saveLedgerAssignments(form:FormData) {
  const actor=await readAdminSession();
  if(!actor||!ownsWorkspace(actor))redirect("/admin");
  const saved=assignLedgerAccess(actor,Number(form.get("account")),form);
  if(saved)for(const path of ["/admin/profile","/admin/administration/payments","/admin/administration/payments/[account]"]) revalidatePath(path,"page");
  redirect("/admin/administration/payments?result="+(saved?"access-saved":"access-invalid"));
}
