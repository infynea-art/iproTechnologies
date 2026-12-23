"use server";

import { capturePriceListChanges,ensurePriceListBaseline } from "@/lib/price-list";

import { readAdminSession } from "@/app/admin/session";
import { requireWorkspaceApproval,purchaseImpact } from "@/lib/administration-approval";
import { contacts,pricingRules } from "@/lib/b2b/store";
import { availableB2BStock,wholesalePrice } from "@/lib/b2b/inventory";
import { saleItemsWithComponentCharges } from "@/lib/sale-component-changes.mjs";
import { modelPrices,productPriceKey } from "@/lib/model-prices.mjs";
import { staffDb } from "@/lib/staff-db.mjs";
import { administrativeAudit,canConfirmWorkspaceOperation,hasWorkspacePermission } from "@/lib/workspace-policy.mjs";
import { eligibleSaleLaptops,fullSaleEdit,saleLocationsFor } from "@/lib/workspace-sales.mjs";
import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect, RedirectType } from "next/navigation";
import { findSalesCustomerLocations, findSalesCustomersByName, postWorkspaceSale, saveSaleDraft } from "@/lib/workspace-sales.mjs";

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
  const editSale=form.get("editSale");
  const correction=editSale?{id:Number(editSale),version:String(form.get("editVersion")??""),reason:String(form.get("editReason")??"")}:undefined;
  if(correction&&(!Number.isSafeInteger(correction.id)||correction.id<1||input?.b2bContact))return {error:"Check the sale correction."};
  const actor=await readAdminSession();
  if(!actor||!saleLocationsFor(actor).includes(String(input?.location??"")))
    return {error:"Sale access is required at this selling location."};
  const edit=correction?fullSaleEdit(actor,correction.id):undefined;
  if(correction&&(!edit||edit.version!==correction.version||edit.initial.location!==input.location))
    return {error:"The sale changed or is unavailable for editing. Reload the sale before saving."};
  if(edit?.blockers.length)return {error:edit.blockers[0]};
  if(!edit&&!canConfirmWorkspaceOperation(actor,"Sales"))return {error:"Sale confirmation access is required."};
  if(input?.b2bContact&&!hasWorkspacePermission(actor,"Sensitive","Customer Information"))return {error:"B2B customer access is required."};
  const contact = input?.b2bContact ? contacts(actor).find(row=>row.id===Number(input.b2bContact)) : undefined;
  if(input?.b2bContact && !contact)return {error:"Choose an active B2B contact."};
  const negotiation = String(input?.b2bNegotiation??"").trim().slice(0,500);
  if(contact){
    input.customer={...input.customer,category:contact.category,name:contact.name,phone:contact.mobile,email:contact.email||"__none__",reference:input.customer?.reference||"__none__",location:contact.address.slice(0,150)};
  }
  if(Array.isArray(input?.items)&&Array.isArray(input?.payments)&&input.items.length<=100&&input.payments.length<=30) {
    const chargedItems=saleItemsWithComponentCharges(input.items);
    const total=chargedItems.reduce((sum:number,line:{price?:string;quantity?:number})=>sum+purchaseImpact(line?.price)*Number(line?.quantity??1),0);
    const received=input.payments.reduce((sum:number,line:{amount?:string})=>sum+purchaseImpact(line?.amount),0);
    const stock=new Map([...eligibleSaleLaptops(String(input.location??"")),...(edit?.laptops ?? [])].map((item)=>[item.token,item]));
    const b2bStock=contact ? availableB2BStock().filter(row=>row.location===input.location) : [];
    const rules=contact ? pricingRules() : [];
    const prices=modelPrices();
    let shortfall=0;
    for(const line of chargedItems) {
      const b2bItem=b2bStock.find(row=>row.id===line?.id&&row.kind===line.kind);
      const orderQuantity=b2bItem?chargedItems.reduce((count:number,item:{id:string;kind:string;quantity:number})=>
        count+(b2bStock.some(row=>row.id===item.id&&row.kind===item.kind&&row.product===b2bItem.product&&row.kind===b2bItem.kind)?Number(item.quantity):0),0):0;
      const wholesale=b2bItem&&contact?wholesalePrice(b2bItem,contact.category,orderQuantity,rules):undefined;
      const price=purchaseImpact(line?.price);
      if(contact&&price!==wholesale&&!negotiation)return {error:"Enter a negotiated price reason for prices outside the approved B2B rules."};
      const unit=line?.kind==="laptop" ? stock.get(String(line.id??"")) : undefined;
      const finalPrice=line.kind==="quantity"?prices.get(productPriceKey(String(line.id??"")))?.final:unit?.final_price??unit?.fields["Final Price"];
      const approved=wholesale??purchaseImpact(finalPrice);
      const original=edit?.initial.items.find(item=>item.kind===line.kind&&item.id===line.id);
      if(!original||price<purchaseImpact(original.price)||Number(line.quantity)>original.quantity)
        shortfall+=Math.max(0,approved-price)*Number(line?.quantity??1);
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
  let result;
  try {
    ensurePriceListBaseline();
    result=postWorkspaceSale(token,input,contact ? (sale,replayed)=>{
      const db=staffDb();
      if(replayed){
        const existing=db.prepare("SELECT contact FROM workspace_b2b_sales WHERE sale=?").get(sale);
        if(existing?.contact!==contact.id)throw new Error("This sale request was already used for another customer.");
        return;
      }
      db.prepare("INSERT INTO workspace_b2b_sales VALUES(?,?)").run(sale,contact.id);
      db.prepare("UPDATE workspace_b2b_contacts SET businessStatus='Existing Buyer' WHERE id=?").run(contact.id);
      if(negotiation)administrativeAudit(actor.id,"B2B Management","Negotiated sale pricing",String(sale),null,{contact:contact.id},negotiation);
    } : undefined,correction);
  } catch(error){return {error:error instanceof Error ? error.message : "The sale could not be saved."};}
  if (!("id" in result) || !result.id) return { error: result.error };
  revalidatePath("/admin/b2b");
  revalidatePath("/admin/customers");
  revalidatePath("/admin");
  revalidatePath("/admin/transactions");
  revalidatePath("/admin/sales");
  revalidatePath("/admin/reports");
  revalidatePath("/admin/finance");
  revalidatePath("/admin/administration/payments");
  revalidatePath("/admin/administration/payments/[account]","page");
  capturePriceListChanges();
  revalidatePath("/admin/price-list");
  revalidatePath("/admin/inventory/toys");
  revalidatePath("/admin/inventory");
  revalidatePath("/admin/inventory/quantity");
  revalidatePath("/");
  if(correction)redirect(`/admin/sales/${result.id}?edited=1`,RedirectType.replace);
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

export async function lookupSaleLocations(query:string):Promise<string[]> {
  return findSalesCustomerLocations((await cookies()).get("ipro_workspace")?.value ?? "",query);
}
