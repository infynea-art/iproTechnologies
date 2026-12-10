"use server";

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
import { postLaptopReceipt } from "@/lib/laptop-receipts.mjs";
import { saveStockDraft, clearStockDraft } from "@/lib/stock-drafts.mjs";
import { postQuantityReceipt } from "@/lib/quantity-receipts.mjs";

export type StockResult = {
  error?: string;
  saved?: boolean;
  first?: number;
  last?: number;
  productId?: string;
  category?: string;
  quantity?: number;
  location?: string;
  date?: string;
  reference?: string;
  receiptNumber?: string;
  whatsappMessage?: string;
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
  const result = category === "Laptop" ? postLaptopReceipt(token,form,queueStockInService,payment) : postQuantityReceipt(token,form,payment);
  if (result.error) return { error: result.error };

  clearStockDraft(token, String(form.get("request")));
  revalidatePath("/admin");
  revalidatePath("/admin/inventory");
  revalidatePath("/admin/service");
  revalidatePath("/admin/transfers");
  revalidatePath("/admin/reports");
  revalidatePath("/admin/finance");
  revalidatePath("/admin/administration/payments");
  revalidatePath("/admin/administration/payments/[account]","page");
  revalidatePath("/admin/stock/in");
  revalidatePath("/admin/inventory/import/records");
  const reference = String(form.get("request"));
  const receiptNumber = stockOperationReferences().get(`/admin/stock/in/${reference}`);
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
