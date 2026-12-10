"use server";

import { readAdminSession } from "@/app/admin/session";
import { staffDb,transact } from "@/lib/staff-db.mjs";
import { ledgerDate } from "@/lib/account-ledger";
import { dateToday } from "@/lib/service-workflow";
import { stockPurchasePayment } from "@/lib/stock-purchase-payments.mjs";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { deleteStockReceipt } from "@/lib/stock-receipt-deletions.mjs";
import { revalidatePath } from "next/cache";
import { correctReceiptDetails } from "@/lib/stock-receipt-corrections.mjs";

type CorrectionResult = { error?: string; saved?: boolean };

export async function correctReceipt(_: CorrectionResult, form: FormData): Promise<CorrectionResult> {
  const token = (await cookies()).get("ipro_workspace")?.value ?? "";
  const result = correctReceiptDetails(token, form);
  if ("saved" in result && result.saved) {
    revalidatePath("/admin/stock/in");
    revalidatePath("/admin/stock/in/[receipt]", "page");
    revalidatePath("/admin/inventory");
    revalidatePath("/admin/transfers");
    revalidatePath("/admin");
    revalidatePath("/admin/reports");
  }
  return result;
}


export async function removeReceipt(_: CorrectionResult, form: FormData): Promise<CorrectionResult> {
  if (form.get("confirmPermanentDelete") !== "confirmed") return {error:"Confirm permanent deletion to continue."};
  const token = (await cookies()).get("ipro_workspace")?.value ?? "";
  const result = deleteStockReceipt(token,form);
  if (!("deleted" in result) || !result.deleted) return { error: result.error };
  for (const path of ["/admin","/admin/stock/in","/admin/transfers","/admin/inventory","/admin/inventory/quantity","/admin/service","/admin/sales/new","/"]) revalidatePath(path);
  revalidatePath("/admin/stock/in/[receipt]","page");
  revalidatePath("/admin");
  revalidatePath("/admin/reports");
  redirect("/admin/stock/in?result=receipt-deleted");
}


export async function reverseSupplierPayment(form:FormData) {
  const owner=await readAdminSession();
  if(owner?.role!=="Owner / Super Admin")redirect("/admin/login");
  const id=String(form.get("receipt")??"");
  if(!/^[a-f0-9-]{36}$/.test(id))redirect("/admin/stock/in");
  const date=String(form.get("date")??"");
  const reason=String(form.get("reason")??"").trim();
  const saved=ledgerDate(date)&&date<=dateToday()&&Boolean(reason)&&reason.length<=500&&form.get("confirmed")==="yes"&&transact(()=>{
    const payment=stockPurchasePayment(id);
    if(!payment||payment.reversed_on||date<String(payment.date))return false;
    return Boolean(staffDb().prepare("UPDATE workspace_purchase_payments SET reversed_on=?,reversed_by=?,reversal_reason=? WHERE receipt_id=? AND reversed_on IS NULL")
      .run(date,owner.id,reason,id).changes);
  });
  revalidatePath("/admin/finance");
  revalidatePath("/admin");
  revalidatePath("/admin/reports");
  revalidatePath("/admin/administration/payments");
  revalidatePath("/admin/administration/payments/[account]","page");
  redirect(`/admin/stock/in/${id}?payment=${saved?"reversed":"invalid"}#supplier-payment`);
}
