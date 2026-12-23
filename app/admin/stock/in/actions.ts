"use server";

import { capturePriceListChanges,ensurePriceListBaseline } from "@/lib/price-list";

import { stockWhatsAppMessage } from "@/lib/stock-whatsapp";
import { ledgerDate,ledgerMoney } from "@/lib/account-ledger";
import { dateToday } from "@/lib/service-workflow";
import { paymentAccountAt,provisionPaymentAccounts,salePaymentAccounts } from "@/lib/workspace-sales.mjs";
import { recordStockPurchasePayment } from "@/lib/stock-purchase-payments.mjs";
import { readAdminSession } from "@/app/admin/session";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { stockOperationReferences } from "@/lib/operation-references";
import { revalidatePath } from "next/cache";
import { queueStockInService } from "@/lib/workspace-service";
import { stockReceiptPartId,stockReceiptBatchHref } from "@/lib/stock-receipt-references.mjs";
import { stockOperationHistory,stockOperationShareMessage } from "@/lib/stock-operation-history";
import { validDraftId } from "@/lib/stock-drafts.mjs";
import { postLaptopReceipt,postLaptopReceiptBatch } from "@/lib/laptop-receipts.mjs";
import { saveStockDraft, clearStockDraft } from "@/lib/stock-drafts.mjs";
import { postQuantityReceipt } from "@/lib/quantity-receipts.mjs";

export type StockResult = {
  error?: string;
  saved?: boolean;
  first?: number;
  last?: number;
  tokens?: string[];
  productId?: string;
  category?: string;
  quantity?: number;
  location?: string;
  date?: string;
  reference?: string;
  receiptNumber?: string;
  whatsappMessage?: string;
  href?: string;
};

export async function confirmStockIn(_: StockResult, form: FormData): Promise<StockResult> {
  const token = (await cookies()).get("ipro_workspace")?.value ?? "";
  if (form.get("intent") === "draft") {
    const saved = saveStockDraft(token, form);
    if ("saved" in saved && saved.saved) revalidatePath("/admin/stock/in");
    return saved;
  }
  const category = String(form.get("category"));
  let payment:((receipt:string,owner:number)=>void)|undefined;
  if(form.get("recordPurchasePayment")==="yes") {
    const actor=await readAdminSession();
    if(actor?.role!=="Owner / Super Admin")return {error:"Owner access is required."};
    provisionPaymentAccounts();
    const location=String(form.get("location")??"");
    const account=salePaymentAccounts().find((row)=>row.id===Number(form.get("purchaseAccount"))&&paymentAccountAt(row,location));
    const amount=ledgerMoney(String(form.get("purchaseAmount")??""));
    const date=String(form.get("purchaseDate")??"");
    const reference=String(form.get("purchasePaymentReference")??"").trim();
    if(!account||!amount||!ledgerDate(date)||date>dateToday()||reference.length>150)return {error:"Enter a valid purchase payment date, account and amount."};
    payment=(receipt,owner)=>recordStockPurchasePayment(receipt,owner,{account:account.id,amount,date,location,reference});
  }
  if(await readAdminSession())ensurePriceListBaseline();
  const reference = String(form.get("request"));
  const incoming: FormData[] = [form];
  const additional = form.get("additionalModels");
  if(typeof additional==="string"&&additional){
    if(category!=="Laptop"||!validDraftId(reference))return {error:"Check the models on this receipt."};
    let models:unknown;
    try { models=JSON.parse(additional); } catch { return {error:"Check the models on this receipt."}; }
    if(!Array.isArray(models))return {error:"Check the models on this receipt."};
    const queued:FormData[]=[];
    for(const [index,entries] of models.entries()){
      if(!Array.isArray(entries)||!entries.every(entry=>Array.isArray(entry)&&entry.length===2&&entry.every(value=>typeof value==="string")))
        return {error:"Check the model details."};
      const model=new FormData();
      for(const [key,value] of entries)model.append(key,value);
      model.set("request",stockReceiptPartId(reference,index));
      model.set("location",String(form.get("location")));
      model.set("date",String(form.get("date")));
      queued.push(model);
    }
    incoming.unshift(...queued);
  }
  const result = incoming.length>1
    ? postLaptopReceiptBatch(token,incoming,queueStockInService,payment)
    : category==="Laptop" ? postLaptopReceipt(token,form,queueStockInService,payment) : postQuantityReceipt(token,form,payment);
  if ("error" in result && result.error) return { error: result.error };

  clearStockDraft(token, String(form.get("request")));
  revalidatePath("/admin");
  revalidatePath("/admin/transactions");
  capturePriceListChanges();
  revalidatePath("/admin/price-list");
  revalidatePath("/admin/inventory/toys");
  revalidatePath("/admin/inventory");
  revalidatePath("/admin/service");
  revalidatePath("/admin/transfers");
  revalidatePath("/admin/reports");
  revalidatePath("/admin/finance");
  revalidatePath("/admin/administration/payments");
  revalidatePath("/admin/administration/payments/[account]","page");
  revalidatePath("/admin/stock/in");
  revalidatePath("/admin/inventory/import/records");
  const references=stockOperationReferences();
  const receiptNumber = references.get(`/admin/stock/in/${reference}`);
  if("receipts" in result){
    const href=stockReceiptBatchHref(reference);
    const group=stockOperationHistory().find(row=>row.href===href);
    return {
      category,reference,href,receiptNumber:references.get(href),
      quantity:incoming.reduce((total,model)=>total+Number(model.get("quantity")),0),
      location:String(form.get("location")),date:String(form.get("date")),
      tokens:result.receipts.flatMap(receipt=>receipt.tokens??[]),
      whatsappMessage:group?stockOperationShareMessage(group):undefined,
    };
  }
  return {
    category,
    quantity: Number(form.get("quantity")),
    location: String(form.get("location")),
    date: String(form.get("date")),
    reference,receiptNumber,
    whatsappMessage:stockWhatsAppMessage(reference,receiptNumber),
    ...result,
  };
}


export async function deleteStockDraft(form: FormData) {
  if (form.get("confirmPermanentDelete") !== "confirmed") return;
  const token = (await cookies()).get("ipro_workspace")?.value ?? "";
  const removed = clearStockDraft(token,String(form.get("draft") ?? ""),true);
  if (removed) revalidatePath("/admin/stock/in");
  redirect(`/admin/stock/in?result=${removed ? "draft-deleted" : "draft-missing"}`);
}
