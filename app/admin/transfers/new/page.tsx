import { canMoveFaultyQuantity } from "@/lib/transfer-eligibility.mjs";
import { DeleteDraftButton } from "@/app/admin/delete-draft-button";
import { employeeSubmenus } from "@/lib/employee-navigation";
import { transferSubmenu } from "../../workspace-menu";
import { OperationHistory } from "../operation-history";
import { canViewFullWorkspace,canConfirmWorkspaceOperation,canUseLocation,hasWorkspacePermission,masterOptions,masterRows,transactionLocationsFor } from "@/lib/workspace-policy.mjs";
import { Suspense } from "react";
import { randomUUID } from "node:crypto";
import { notFound, redirect } from "next/navigation";
import { readAdminSession } from "@/app/admin/session";
import { quantityProducts } from "@/lib/quantity-receipts.mjs";
import { transferCarrierMethods, transferLaptopStock, transferLocation, transferLocations, transferPurposes } from "@/lib/stock-transfers.mjs";
import Link from "next/link";
import { readOperationDraft } from "@/lib/operation-drafts";
import { TransferForm,type MoveDraft } from "./transfer-form";

export default function NewTransferPage(props:PageProps<"/admin/transfers/new">) {
  return <Suspense fallback={<p className="admin-inventory" role="status">Loading workspace…</p>}><NewTransferContent {...props}/></Suspense>;
}

async function NewTransferContent({searchParams}:PageProps<"/admin/transfers/new">) {
  const user = await readAdminSession();
  if (!user) redirect("/admin/login");
  if (!canConfirmWorkspaceOperation(user,"Stock Operations")) notFound();
  const locations=transactionLocationsFor("transfers",transferLocations).filter(site=>canUseLocation(user,site));
  const laptops = transferLaptopStock().filter(item=>locations.includes(transferLocation(item.location))).map(({token,serial,status,location,custodian,fields}) => ({
    token,serial,status,location:transferLocation(location),custodian,
    brand:String(fields.Brand ?? ""),model:String(fields.Model ?? ""),processor:String(fields.Variant ?? fields.Processor ?? ""),
    ram:String(fields.RAM ?? ""),ssd:String(fields.SSD ?? ""),condition:String(fields.Condition ?? ""),
    fields:Object.fromEntries(Object.entries(fields).filter(([key]) => !/price|sale between|remarks/i.test(key)).map(([key,value]) => [key,String(value ?? "")])),
  }));
  const params=await searchParams;
  const {token,purpose}=params;
  const unit=typeof token==="string"?laptops.find((item)=>item.token.toLowerCase()===token.toLowerCase()&&item.location&&
    ["On hand","Service","Inspection Pending","Pending QC","Unverified","Outside Service"].includes(item.status)):undefined;
  const allowed=employeeSubmenus(user);
  if(purpose==="Service Stock Move"&&(!allowed||allowed.includes(transferSubmenu("Stock Move")))){
    redirect(transferSubmenu("Stock Move")+(typeof token==="string"?"&"+new URLSearchParams({token}):""));
  }
  const choices=masterRows("Transfer Purposes",transferPurposes).filter((row)=>row.active&&(row.original!=="Service Stock Move"||purpose==="Service Stock Move")&&(!allowed||allowed.includes(transferSubmenu(row.original))));
  if(!choices.length||typeof purpose==="string"&&!choices.some(row=>row.original===purpose))notFound();
  const initialPurpose=typeof purpose==="string"&&transferPurposes.includes(purpose)?purpose:undefined;
  const saved=readOperationDraft<MoveDraft>(user.id,"move:"+(initialPurpose??""));
  const availableDraft=saved&&choices.some(choice=>choice.original===saved.purpose)&&
    [saved.source,saved.destination].every(site=>!site||locations.includes(site))?saved:undefined;
  const draft=params.draft==="1"?availableDraft:undefined;
  const resumeHref="/admin/transfers/new?"+new URLSearchParams({...initialPurpose?{purpose:initialPurpose}:{},draft:"1"});
  const products=quantityProducts();
  const product=initialPurpose==="Stock Move"&&!draft&&!unit&&typeof params.product==="string"
    ? products.find(item=>item.id===params.product):undefined;
  const productSource=product?[params.location,transferLocation(user.location),...locations].find((site):site is string=>
    typeof site==="string"&&locations.includes(site)&&(product.balances[site]>0||canMoveFaultyQuantity(product.category)&&product.faulty[site]>0)):undefined;
  return <main className="admin-inventory admin-transfers">
    <h1>{initialPurpose==="Service Move"?"Service Move Others":initialPurpose||"New Move"}</h1>
    {availableDraft&&<div className="inventory-actions">
      {draft?<span role="status">Saved draft loaded.</span>:<Link href={resumeHref}>Resume saved draft</Link>}
      {hasWorkspacePermission(user,"Stock Operations","Delete Draft")&&
        <DeleteDraftButton key={availableDraft.request} scope={"move:"+(initialPurpose??"")} request={availableDraft.request}/>}
    </div>}
    <TransferForm key={JSON.stringify([initialPurpose,unit?.token,product?.id,productSource,draft?.request])} request={draft?.request??randomUUID()} draft={draft}
      date={new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Kolkata"}).format(new Date())} source={unit?.location||productSource||transferLocation(user.location)} initialProduct={productSource&&product?{id:product.id,category:product.category,faulty:!(product.balances[productSource]>0),issues:product.issues,serviceHold:product.serviceHold}:undefined} initialPurpose={initialPurpose} initialToken={initialPurpose&&!draft?unit?.token:undefined}
      locations={locations} purposes={choices.map((row)=>String(row.original))} purposeLabels={Object.fromEntries(choices.map((row)=>[row.original,row.value]))} carrierMethods={masterOptions("Transport Methods",transferCarrierMethods)} laptops={laptops} products={products.map(product=>({...product,
        ...Object.fromEntries((["balances","faulty","reserved","repair"] as const).map(key=>[
          key,Object.fromEntries(Object.entries(product[key]).filter(([site])=>locations.includes(site))),
        ])),
      }))} />
    {initialPurpose&&canViewFullWorkspace(user) && <OperationHistory params={params} fixedPurpose={initialPurpose} actionPath="/admin/transfers/new"/>}
  </main>;
}
