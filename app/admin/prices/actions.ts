"use server";

import { revalidatePath } from "next/cache";
import { redirect,RedirectType } from "next/navigation";
import { readAdminSession } from "../session";
import { administrativeAudit,hasWorkspacePermission } from "@/lib/workspace-policy.mjs";
import { modelPriceCatalog } from "@/lib/model-price-catalog";
import { writeModelPrices } from "@/lib/model-prices.mjs";
import { transact } from "@/lib/staff-db.mjs";
import { capturePriceListChanges,ensurePriceListBaseline } from "@/lib/price-list";

export async function saveModelPrice(_:string,form:FormData) {
  const actor=await readAdminSession();
  if(!actor||!hasWorkspacePermission(actor,"Prices","View")||!hasWorkspacePermission(actor,"Prices","Edit"))
    return "Prices edit access is required.";
  const key=String(form.get("key")??"");
  const normalize=(value:FormDataEntryValue|null)=>{
    const raw=String(value??"").trim();
    if(!raw)return null;
    if(/^none$/i.test(raw))return "";
    const amount=raw.replace(/,/g,"");
    return /^\d{1,8}(?:\.\d{1,2})?$/.test(amount)?String(Number(amount)):undefined;
  };
  const offer=normalize(form.get("offer")),final=normalize(form.get("final"));
  if(offer===undefined)return "Enter a valid offer price.";
  if(final===undefined)return "Enter a valid final price.";
  if(offer===null&&final===null)return "Enter at least one price.";
  ensurePriceListBaseline();
  const error=transact(()=>{
    const row=modelPriceCatalog().find(item=>item.key===key);
    if(!row||JSON.stringify(row.assigned)!==form.get("version"))return "The model prices changed. Reload the page and try again.";
    const next={offer:offer??row.assigned.offer,final:final??row.assigned.final};
    if(JSON.stringify(next)===JSON.stringify(row.assigned))return "";
    writeModelPrices(key,next);
    administrativeAudit(actor.id,"Prices","Update model prices",row.name,{configuration:row.configuration,...row.assigned},
      {configuration:row.configuration,...next});
    return "";
  });
  if(error)return error;
  capturePriceListChanges();
  revalidatePath("/admin","layout");
  revalidatePath("/");
  const params=new URLSearchParams({saved:"1"});
  for(const field of ["q","category","brand","location","sort","direction","page"]){
    const value=String(form.get(field)??"").slice(0,150);
    if(value)params.set(field,value);
  }
  redirect("/admin/prices?"+params,RedirectType.replace);
}
