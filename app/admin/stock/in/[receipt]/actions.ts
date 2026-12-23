"use server";

import { capturePriceListChanges } from "@/lib/price-list";
import { editableRecordedSpecifications } from "./receipt-specifications";

import { readAdminSession } from "@/app/admin/session";
import { staffDb,transact } from "@/lib/staff-db.mjs";
import { ledgerDate } from "@/lib/account-ledger";
import { dateToday } from "@/lib/service-workflow";
import { stockPurchasePayment } from "@/lib/stock-purchase-payments.mjs";
import { cookies } from "next/headers";
import { redirect,RedirectType } from "next/navigation";
import { deleteStockReceipt } from "@/lib/stock-receipt-deletions.mjs";
import { revalidatePath } from "next/cache";
import { canUseLocation,hasWorkspacePermission } from "@/lib/workspace-policy.mjs";
import { correctReceiptDetails } from "@/lib/stock-receipt-corrections.mjs";

type CorrectionResult = { error?: string };

export async function correctReceipt(_: CorrectionResult, form: FormData): Promise<CorrectionResult> {
  const token = (await cookies()).get("ipro_workspace")?.value ?? "";
  const result = correctReceiptDetails(token, form);
  if ("saved" in result && result.saved) {
    revalidatePath("/admin/stock/in");
    revalidatePath("/admin/stock/in/[receipt]", "page");
    capturePriceListChanges();
    revalidatePath("/admin/price-list");
    revalidatePath("/admin/inventory");
    revalidatePath("/admin/transfers");
    revalidatePath("/admin");
    revalidatePath("/admin/transactions");
    revalidatePath("/admin/reports");
    redirect(`/admin/stock/in/${String(form.get("receipt"))}?corrected=1`,RedirectType.replace);
  }
  return result;
}


export async function removeReceipt(_: CorrectionResult, form: FormData): Promise<CorrectionResult> {
  if (form.get("confirmPermanentDelete") !== "confirmed") return {error:"Confirm permanent deletion to continue."};
  const token = (await cookies()).get("ipro_workspace")?.value ?? "";
  const result = deleteStockReceipt(token,form);
  if (!("deleted" in result) || !result.deleted) return { error: result.error };
  for (const path of ["/admin","/admin/transactions","/admin/stock/in","/admin/transfers","/admin/inventory","/admin/inventory/quantity","/admin/service","/admin/sales/new","/"]) revalidatePath(path);
  revalidatePath("/admin/stock/in/[receipt]","page");
  revalidatePath("/admin");
  revalidatePath("/admin/transactions");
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
  revalidatePath("/admin/transactions");
  revalidatePath("/admin/reports");
  revalidatePath("/admin/administration/payments");
  revalidatePath("/admin/administration/payments/[account]","page");
  redirect(`/admin/stock/in/${id}?payment=${saved?"reversed":"invalid"}#supplier-payment`);
}

export async function correctRecordedReceipt(receiptId:string,index:number,grouped:boolean,_:CorrectionResult,form:FormData):Promise<CorrectionResult> {
  const actor=await readAdminSession();
  if(!actor||!hasWorkspacePermission(actor,"Stock Operations","Edit")||!hasWorkspacePermission(actor,"Sensitive","Historical Transaction Corrections"))return {error:"Receipt correction access is required."};
  const {recordedReceipts}=await import("@/lib/recorded-receipts");
  const {administrativeAudit,resolveWorkspaceLocation}=await import("@/lib/workspace-policy.mjs");
  const value=(key:string)=>String(form.get(key)??"").trim();
  const reason=value("reason");
  if(!reason||reason.length>500||!ledgerDate(value("date")))return {error:"Enter a valid date and a reason for the correction."};
  const outcome=transact(()=>{
    const line=recordedReceipts().find(row=>row.id===receiptId)?.lines.find(row=>row.index===index);
    if(!line||!line.edit&&!line.detailEdit)return {error:"Receipt line unavailable."};
    if(JSON.stringify([line.fields,line.date,line.location,line.identifiers,line.remarks])!==value("version"))
      return {error:"This receipt changed. Reopen it before saving another correction."};
    const db=staffDb();
    const requestedLocation=value("location");
    const location=requestedLocation===line.location?line.location:resolveWorkspaceLocation(requestedLocation);
    if(!location)return {error:"Select a valid receiving location."};
    if(!canUseLocation(actor,line.location)||!canUseLocation(actor,location))return {error:"Receiving location access is required."};
    const specs=Object.fromEntries([...form].filter(([key])=>key.startsWith("spec:")).map(([key,val])=>[key.slice(5),String(val).trim()]));
    if(Object.entries(specs).some(([key,val])=>!editableRecordedSpecifications.includes(key)||val.length>180)||value("remarks").length>2000)
      return {error:"Check the specification and remarks values."};
    const token=value("token");
    const original=line.identifiers.join(", ");
    if(line.laptop&&token!==original){
      if(!/^[1-9]\d{0,8}$/.test(token))return {error:"Enter a positive whole token number."};
      const known=db.prepare("SELECT 1 FROM inventory_units WHERE token=?");
      if(known.get(token)||recordedReceipts().some(row=>row.lines.some(item=>item.laptop&&item.identifiers.includes(token))))
        return {error:`Token ${token} already exists.`};
      if(line.identifiers.length>1||line.identifiers.some(id=>known.get(id)))
        return {error:"This historical token is linked to inventory or a grouped entry. Correct the linked inventory record before changing its receipt reference."};
    }
    const changedSpecs=Object.fromEntries(Object.entries(specs).filter(([key,val])=>val!==(line.fields[key]??"")));
    const updates=[
      line.detailEdit&&{...line.detailEdit,values:{...changedSpecs,"Receipt Date":value("date"),"Receiving Location":location,
        Remarks:value("remarks"),...(line.laptop&&token!==original?{"Token / Stock IN No. (after posting)":token}:{})}},
      line.edit&&{...line.edit,values:{...(!line.detailEdit?changedSpecs:{}),Date:value("date"),"To Location":location,
        Remarks:value("remarks"),...(line.laptop&&token!==original?{"Token NO.":token}:{})}},
    ];
    for(const row of updates){
      if(!row)continue;
      const prior=db.prepare("SELECT normalized FROM workspace_import_rows WHERE batch_id=? AND sheet=? AND source_row=?").get(row.batch,row.sheet,row.row);
      if(!prior)throw new Error("Receipt source row unavailable.");
      db.prepare("UPDATE workspace_import_rows SET normalized=? WHERE batch_id=? AND sheet=? AND source_row=?")
        .run(JSON.stringify({...JSON.parse(String(prior.normalized)),...row.values}),row.batch,row.sheet,row.row);
    }
    administrativeAudit(actor.id,"Stock IN","Correct recorded receipt",receiptId,line,{location,token,specs,date:value("date")},reason);
    return {saved:true};
  });
  if(outcome.saved){
    revalidatePath("/admin/stock/in");
    revalidatePath("/admin/stock/in/[receipt]","page");
    revalidatePath("/admin/stock/in/day");
    revalidatePath("/admin");
    revalidatePath("/admin/transactions");
    revalidatePath("/admin/transfers");
    revalidatePath("/admin/inventory");
    const href="/admin/stock/in/"+encodeURIComponent(receiptId);
    const group=grouped?(await import("@/lib/stock-operation-history")).stockOperationHistory()
      .find(row=>row.receipts?.some(original=>original.href==="/admin/stock/in/"+receiptId)):undefined;
    redirect(group?group.href+"&corrected=1":href+"?corrected=1",RedirectType.replace);
  }
  return outcome;
}
