import { OperationHistory } from "../operation-history";
import { masterOptions,masterRows,transactionLocationsFor } from "@/lib/workspace-policy.mjs";
import { Suspense } from "react";
import { randomUUID } from "node:crypto";
import { notFound, redirect } from "next/navigation";
import { readAdminSession } from "@/app/admin/session";
import { quantityProducts } from "@/lib/quantity-receipts.mjs";
import { transferCarrierMethods, transferLaptopStock, transferLocation, transferLocations, transferPurposes } from "@/lib/stock-transfers.mjs";
import { TransferForm } from "./transfer-form";

export default function NewTransferPage(props:PageProps<"/admin/transfers/new">) {
  return <Suspense fallback={<p className="admin-inventory" role="status">Loading workspace…</p>}><NewTransferContent {...props}/></Suspense>;
}

async function NewTransferContent({searchParams}:PageProps<"/admin/transfers/new">) {
  const user = await readAdminSession();
  if (!user) redirect("/admin/login");
  if (user.role !== "Owner / Super Admin") notFound();
  const laptops = transferLaptopStock().map(({token,serial,status,location,custodian,fields}) => ({
    token,serial,status,location:transferLocation(location),custodian,
    brand:String(fields.Brand ?? ""),model:String(fields.Model ?? ""),processor:String(fields.Variant ?? fields.Processor ?? ""),
    ram:String(fields.RAM ?? ""),ssd:String(fields.SSD ?? ""),condition:String(fields.Condition ?? ""),
    fields:Object.fromEntries(Object.entries(fields).filter(([key]) => !/price|sale between|remarks/i.test(key)).map(([key,value]) => [key,String(value ?? "")])),
  }));
  const params=await searchParams;
  const {token,purpose}=params;
  const unit=typeof token==="string"?laptops.find((item)=>item.token.toLowerCase()===token.toLowerCase()&&item.location&&
    ["On hand","Service","Inspection Pending","Pending QC","Unverified","Outside Service"].includes(item.status)):undefined;
  const choices=masterRows("Transfer Purposes",transferPurposes).filter((row)=>row.active);
  const initialPurpose=typeof purpose==="string"&&transferPurposes.includes(purpose)?purpose:undefined;
  return <main className="admin-inventory admin-transfers">
    <h1>{initialPurpose==="Service Move"?"Service Move Others":initialPurpose||"New Move"}</h1>
    <TransferForm key={JSON.stringify([initialPurpose,unit?.token])} request={randomUUID()}
      date={new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Kolkata"}).format(new Date())} source={unit?.location||transferLocation(user.location)} initialPurpose={initialPurpose} initialToken={initialPurpose?unit?.token:undefined}
      locations={transactionLocationsFor("transfers",transferLocations)} purposes={choices.map((row)=>String(row.original))} purposeLabels={Object.fromEntries(choices.map((row)=>[row.original,row.value]))} carrierMethods={masterOptions("Transport Methods",transferCarrierMethods)} laptops={laptops} products={quantityProducts()} />
    {initialPurpose && <OperationHistory params={params} fixedPurpose={initialPurpose} actionPath="/admin/transfers/new"/>}
  </main>;
}
