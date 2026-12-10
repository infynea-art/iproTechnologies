"use server";

import { readAdminSession } from "@/app/admin/session";
import { requireWorkspaceApproval,purchaseImpact } from "@/lib/administration-approval";
import { eligibleSaleLaptops } from "@/lib/workspace-sales.mjs";
import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { findSalesCustomersByName, postWorkspaceSale, saveSaleDraft } from "@/lib/workspace-sales.mjs";

export async function confirmSale(_: { error?: string; saved?: boolean }, form: FormData): Promise<{ error?: string; saved?: boolean }> {
  const encoded = form.get("sale");
  if (typeof encoded !== "string" || encoded.length > 100_000) return { error: "The sale form is invalid." };
  let input;
  try { input = JSON.parse(encoded); } catch { return { error: "The sale form is invalid." }; }
  const token = (await cookies()).get("ipro_workspace")?.value ?? "";
  if (form.get("intent") === "draft") {
    if (!saveSaleDraft(token,input)) return { error: "The draft could not be saved." };
    revalidatePath("/admin/sales/new");
    return { saved: true };
  }
  const actor=await readAdminSession();
  if(actor?.role!=="Owner / Super Admin")return {error:"Owner access is required."};
  if(Array.isArray(input?.items)&&Array.isArray(input?.payments)&&input.items.length<=100&&input.payments.length<=30) {
    const total=input.items.reduce((sum:number,line:{price?:string;quantity?:number})=>sum+purchaseImpact(line?.price)*Number(line?.quantity??1),0);
    const received=input.payments.reduce((sum:number,line:{amount?:string})=>sum+purchaseImpact(line?.amount),0);
    const stock=new Map(eligibleSaleLaptops(String(input.location??"")).map((item)=>[item.token,item]));
    let shortfall=0;
    for(const line of input.items)if(line?.kind==="laptop") {
      const unit=stock.get(String(line.id??""));
      const approved=purchaseImpact(unit?.final_price??unit?.fields["Final Price"]);
      shortfall+=Math.max(0,approved-purchaseImpact(line.price));
    }
    const approval=total>received?requireWorkspaceApproval(actor,"Customer Credit Sales",total-received,form,"New sale"):undefined;
    if(approval)return {error:approval};
    if(shortfall>0) {
      const priceApproval=requireWorkspaceApproval(actor,"Sales Below Approved Price",shortfall,form,"New sale");
      if(priceApproval)return {error:priceApproval};
      const discountApproval=requireWorkspaceApproval(actor,"Discounts",shortfall,form,"New sale");
      if(discountApproval)return {error:discountApproval};
    }
  }
  const result = postWorkspaceSale(token, input);
  if (!("id" in result) || !result.id) return { error: result.error };
  revalidatePath("/admin");
  revalidatePath("/admin/sales");
  revalidatePath("/admin/reports");
  revalidatePath("/admin/finance");
  revalidatePath("/admin/administration/payments");
  revalidatePath("/admin/administration/payments/[account]","page");
  revalidatePath("/admin/inventory");
  revalidatePath("/admin/inventory/quantity");
  revalidatePath("/");
  redirect(`/admin/sales/${result.id}?completed=1`);
}


type CustomerMatch = {
  name: string; phone: string; reference: string; location: string; email: string; bargaining: string;
  sales: { id: number; date: string; total: number; outstanding: number }[];
  historical: { row: number; sheet: string; batch: string; reference: string; date: string; amount: number }[];
};

export async function lookupSaleCustomer(name: string): Promise<CustomerMatch[]> {
  return findSalesCustomersByName((await cookies()).get("ipro_workspace")?.value ?? "", name);
}
