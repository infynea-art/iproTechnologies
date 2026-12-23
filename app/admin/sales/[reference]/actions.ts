"use server";

import { capturePriceListChanges } from "@/lib/price-list";

import { readAdminSession } from "@/app/admin/session";
import { requireWorkspaceApproval,purchaseImpact } from "@/lib/administration-approval";
import { cookies } from "next/headers";
import { redirect,RedirectType } from "next/navigation";
import { revalidatePath } from "next/cache";
import { correctSalePayment, correctWorkspaceSale, deleteSalePayment, deleteWorkspaceRefund, postSaleBalancePayment, salePayments, saleReversalReview,saleReplacements,voidWorkspaceSale } from "@/lib/workspace-sales.mjs";

export async function recordBalancePayment(_: { error?: string }, form: FormData): Promise<{ error?: string }> {
  const result = postSaleBalancePayment((await cookies()).get("ipro_workspace")?.value ?? "", form);
  if (!("id" in result) || !result.id) return { error: result.error };
  revalidatePath("/admin");
  revalidatePath("/admin/transactions");
  revalidatePath("/admin/sales");
  revalidatePath("/admin/finance");
  revalidatePath("/admin/administration/payments");
  revalidatePath("/admin/administration/payments/[account]","page");
  revalidatePath(`/admin/sales/${result.id}`);
  revalidatePath("/admin/reports");
  redirect(`/admin/sales/${result.id}?tab=payments&payment=recorded`);
}

export async function editConfirmedSale(_: { error?: string }, form: FormData): Promise<{ error?: string }> {
  const result = correctWorkspaceSale((await cookies()).get("ipro_workspace")?.value ?? "",form);
  if (!("id" in result) || !result.id) return { error: result.error };
  revalidatePath("/admin");
  revalidatePath("/admin/transactions");
  revalidatePath("/admin/sales");
  revalidatePath("/admin/finance");
  revalidatePath("/admin/administration/payments");
  revalidatePath("/admin/administration/payments/[account]","page");
  revalidatePath(`/admin/sales/${result.id}`);
  revalidatePath("/admin/reports");
  redirect(`/admin/sales/${result.id}?edited=1`,RedirectType.replace);
}

export async function editPayment(_: { error?: string }, form: FormData): Promise<{ error?: string }> {
  const actor=await readAdminSession();
  if(actor?.role!=="Owner / Super Admin")return {error:"Owner access is required."};
  const approval=requireWorkspaceApproval(actor,"Payment Corrections",purchaseImpact(form.get("amount")),form,"SALE-"+String(form.get("sale")??""));
  if(approval)return {error:approval};
  const result = correctSalePayment((await cookies()).get("ipro_workspace")?.value ?? "",form);
  if (!("id" in result) || !result.id) return { error: result.error };
  revalidatePath("/admin");
  revalidatePath("/admin/transactions");
  revalidatePath("/admin/sales");
  revalidatePath("/admin/finance");
  revalidatePath("/admin/administration/payments");
  revalidatePath("/admin/administration/payments/[account]","page");
  revalidatePath(`/admin/sales/${result.id}`);
  revalidatePath("/admin/reports");
  redirect(`/admin/sales/${result.id}?tab=payments&payment=edited`,RedirectType.replace);
}

export async function reverseSale(_: { error?: string }, form: FormData): Promise<{ error?: string }> {
  if (form.get("mode") === "deleted" && form.get("refundsPaid") !== "yes" && form.get("confirmPermanentDelete") !== "confirmed") return {error:"Confirm permanent deletion to continue."};
  const actor=await readAdminSession();
  if(actor?.role!=="Owner / Super Admin")return {error:"Owner access is required."};
  const approval=requireWorkspaceApproval(actor,form.get("mode")==="draft"?"Move to Draft":"Transaction Reversals",saleReversalReview(Number(form.get("sale")))?.paymentTotal??0,form,"SALE-"+String(form.get("sale")??""));
  if(approval)return {error:approval};
  const result = voidWorkspaceSale((await cookies()).get("ipro_workspace")?.value ?? "",form);
  if (!("id" in result) || !result.id) return { error: result.error };
  capturePriceListChanges();
  revalidatePath("/admin/price-list");
  for (const path of ["/admin","/admin/transactions","/admin/finance","/admin/administration/payments","/admin/sales","/admin/sales/new","/admin/inventory","/admin/inventory/quantity","/"]) revalidatePath(path);
  revalidatePath(`/admin/sales/${result.id}`);
  revalidatePath("/admin/reports");
  revalidatePath("/admin/administration/payments/[account]","page");
  if (result.draft) redirect(`/admin/sales/new?draft=${encodeURIComponent(result.draft)}`);
  if (form.get("refundsPaid") === "yes") redirect(`/admin/sales/${result.id}?tab=activity&reversed=1`);
  redirect("/admin/sales?removed=1");
}

export async function removePayment(_: { error?: string }, form: FormData): Promise<{ error?: string }> {
  if (form.get("confirmPermanentDelete") !== "confirmed") return {error:"Confirm permanent deletion to continue."};
  if (form.get("paymentEntryError") !== "yes") return {error:"Confirm this was an incorrect or duplicate receipt entry."};
  const actor=await readAdminSession();
  if(actor?.role!=="Owner / Super Admin")return {error:"Owner access is required."};
  const approval=requireWorkspaceApproval(actor,"Payment Corrections",salePayments(Number(form.get("sale"))).find(({line})=>line===Number(form.get("line")))?.amount??0,form,"SALE-"+String(form.get("sale")??""));
  if(approval)return {error:approval};
  const result = deleteSalePayment((await cookies()).get("ipro_workspace")?.value ?? "",form);
  if (!("id" in result) || !result.id) return { error: result.error };
  revalidatePath("/admin");
  revalidatePath("/admin/transactions");
  revalidatePath("/admin/sales");
  revalidatePath("/admin/finance");
  revalidatePath("/admin/administration/payments");
  revalidatePath("/admin/administration/payments/[account]","page");
  revalidatePath(`/admin/sales/${result.id}`);
  revalidatePath("/admin/reports");
  redirect(`/admin/sales/${result.id}?tab=payments&payment=deleted`);
}

export async function removeRefund(_: { error?: string }, form: FormData): Promise<{ error?: string }> {
  if (form.get("confirmPermanentDelete") !== "confirmed") return {error:"Confirm permanent deletion to continue."};
  const actor=await readAdminSession();
  if(actor?.role!=="Owner / Super Admin")return {error:"Owner access is required."};
  const approval=requireWorkspaceApproval(actor,"Payment Corrections",saleReplacements(Number(form.get("sale"))).reduce((total,row)=>total+(row.refund_account_id?row.credit-row.applied:0),0),form,"SALE-"+String(form.get("sale")??""));
  if(approval)return {error:approval};
  const result = deleteWorkspaceRefund((await cookies()).get("ipro_workspace")?.value ?? "",form);
  if (!("id" in result) || !result.id) return {error:result.error};
  capturePriceListChanges();
  revalidatePath("/admin/price-list");
  for (const path of ["/admin","/admin/transactions","/admin/finance","/admin/administration/payments","/admin/sales","/admin/replacements","/admin/reports","/admin/inventory","/admin/customers","/"]) revalidatePath(path);
  revalidatePath("/admin/sales/[reference]","page");
  revalidatePath("/admin/administration/payments/[account]","page");
  redirect(`/admin/sales/${result.id}?tab=payments&payment=refund-deleted#sale-payments`);
}
