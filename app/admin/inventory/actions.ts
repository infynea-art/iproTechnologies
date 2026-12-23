"use server";

import { capturePriceListChanges,ensurePriceListBaseline } from "@/lib/price-list";

import { requireWorkspaceApproval } from "@/lib/administration-approval";
import { revalidatePath } from "next/cache";
import { redirect, RedirectType } from "next/navigation";
import { serviceIssueTextError } from "@/lib/service-workflow";
import { editableQuantityCategories } from "@/lib/transfer-eligibility.mjs";
import { administrativeAudit } from "@/lib/workspace-policy.mjs";
import { quantityFields,quantityProducts } from "@/lib/quantity-receipts.mjs";
import { staffDb,transact } from "@/lib/staff-db.mjs";
import { readAdminSession } from "../session";
import { archiveFaultyInventory,editInventory,inventoryUrl,postInventoryReturn,recordInventoryIssueDisposition } from "@/lib/workspace-inventory";

export async function saveInventoryEdit(_: {error?:string;saved?:boolean},form:FormData):Promise<{error?:string;saved?:boolean}> {
  const user=await readAdminSession();
  if(user?.role!=="Owner / Super Admin")return {error:"Workspace access required."};
  const approval=requireWorkspaceApproval(user,"Stock Adjustments",0,form,String(form.get("token")??"Inventory"));
  if(approval)return {error:approval};
  try {
    ensurePriceListBaseline();
    const error=editInventory(user,form);
    if(error)return {error};
  } catch(error) {
    console.error("Inventory edit failed",error);
    return {error:"Inventory details could not be saved. Reload the token and try again."};
  }
  for(const path of ["/admin/audit","/admin/reports","/admin/inventory","/admin/sales/new","/admin/service","/admin/transactions","/admin","/"]) revalidatePath(path);
  if(form.get("mode")==="details"&&form.has("serviceIssueVersion"))
    redirect(inventoryUrl({token:String(form.get("token")),updated:"1",auditId:/^\d+$/.test(String(form.get("auditId"))) ? String(form.get("auditId")) : undefined}),RedirectType.replace);
  return {saved:true};
}

export async function saveInventoryIssueDisposition(_: {error?:string},form:FormData):Promise<{error?:string}> {
  const actor=await readAdminSession();
  if(!actor)return {error:"Workspace access required."};
  try {
    ensurePriceListBaseline();
    const error=recordInventoryIssueDisposition(actor,form);
    if(error)return {error};
  } catch(error){
    return {error:error instanceof Error?error.message:"The service issues could not be saved."};
  }
  capturePriceListChanges();
  for(const path of ["/admin/audit","/admin","/admin/inventory","/admin/service","/admin/sales/new","/admin/transactions","/admin/price-list","/"])revalidatePath(path);
  redirect(inventoryUrl({token:String(form.get("token")),issueSaved:String(form.get("disposition"))}),RedirectType.replace);
}

export async function saveInventoryReturn(_: {error?:string;saved?:boolean},form:FormData):Promise<{error?:string;saved?:boolean}> {
  const user=await readAdminSession();
  if(user?.role!=="Owner / Super Admin")return {error:"Workspace access required."};
  const error=postInventoryReturn(user,form);
  if(error)return {error};
  for(const path of ["/admin/audit","/admin/reports","/admin/inventory","/admin/sales/new","/admin/service","/admin","/"]) revalidatePath(path);
  return {saved:true};
}


export async function deleteFaultyInventory(_: {error?:string;saved?:boolean},form:FormData):Promise<{error?:string;saved?:boolean}> {
  const user=await readAdminSession();
  if(user?.role!=="Owner / Super Admin")return {error:"Workspace access required."};
  const approval=requireWorkspaceApproval(user,"Stock Adjustments",0,form,String(form.get("token")??"Inventory"));
  if(approval)return {error:approval};
  const error=archiveFaultyInventory(user,form);
  if(error)return {error};
  capturePriceListChanges();
  revalidatePath("/admin/price-list");
  revalidatePath("/admin/inventory");
  revalidatePath("/admin/reports");
  return {saved:true};
}

export async function saveProductDetails(_:string,form:FormData) {
  const actor=await readAdminSession();
  if(actor?.role!=="Owner / Super Admin")return "Workspace access required.";
  const id=String(form.get("product")??"");
  const approval=requireWorkspaceApproval(actor,"Stock Adjustments",0,form,id);
  if(approval)return approval;
  ensurePriceListBaseline();
  const error=transact(()=>{
    const product=quantityProducts().find(item=>item.id===id);
    if(!product||!editableQuantityCategories.includes(product.category))return "Product not found.";
    const labels=quantityFields[product.category as "CPU"|"Monitor"|"RAM"|"SSD"];
    const previous={...Object.fromEntries(labels.map(label=>[label,product.specifications[label]??""])),serviceIssues:product.issues?.join("\n")??""};
    if(JSON.stringify(previous)!==form.get("version"))return "Details changed. Reload the product and try again.";
    const next=Object.fromEntries(labels.map(label=>[label,String(form.get(label)??"").trim()]));
    if(labels.includes("Model")&&!next.Model)return "Enter the model.";
    if(Object.values(next).some(value=>value.length>150))return "Keep each specification within 150 characters.";
    const issues=[...new Set(String(form.get("serviceIssues")??"").split(/\r?\n/).map(issue=>issue.trim()).filter(Boolean))];
    if(issues.length>20)return "Enter up to 20 service issues.";
    const invalid=issues.findIndex(issue=>serviceIssueTextError(issue));
    if(invalid>=0)return `Issue ${invalid+1}. ${serviceIssueTextError(issues[invalid])}`;
    next.serviceIssues=issues.join("\n");
    if(JSON.stringify(next)===JSON.stringify(previous))return "";
    const db=staffDb();
    db.exec("CREATE TABLE IF NOT EXISTS workspace_quantity_product_details (id TEXT PRIMARY KEY, fields TEXT NOT NULL CHECK(json_valid(fields)))");
    db.prepare("INSERT INTO workspace_quantity_product_details VALUES (?,?) ON CONFLICT(id) DO UPDATE SET fields=excluded.fields")
      .run(id,JSON.stringify(next));
    administrativeAudit(actor.id,"Inventory","Edit product details",id,previous,next);
    return "";
  });
  if(error)return error;
  capturePriceListChanges();
  revalidatePath("/admin","layout");
  revalidatePath("/");
  redirect(inventoryUrl({view:"products",product:id,updated:"1"}),RedirectType.replace);
}
