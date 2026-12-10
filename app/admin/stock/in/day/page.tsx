import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { readAdminSession } from "@/app/admin/session";
import { displayDate, parseDisplayDate } from "@/lib/date-format";
import { recordedReceipts } from "@/lib/recorded-receipts";
import { dailyStockInHref, stockOperationHistory } from "@/lib/stock-operation-history";
import { staffDb } from "@/lib/staff-db.mjs";
import { RecordedReceiptDetails, type ReceiptDetailLine } from "../[receipt]/recorded-receipt-details";

export default function DailyStockInPage(props:PageProps<"/admin/stock/in/day">) {
  return <Suspense fallback={<p className="admin-inventory" role="status">Loading Stock IN…</p>}>
    <DailyStockIn {...props}/>
  </Suspense>;
}

async function DailyStockIn({searchParams}:PageProps<"/admin/stock/in/day">) {
  const owner=await readAdminSession();
  if (!owner) redirect("/admin/login");
  if (owner.role!=="Owner / Super Admin") notFound();

  const params=await searchParams;
  const date=typeof params.date==="string" ? parseDisplayDate(displayDate(params.date)) : "";
  const location=typeof params.location==="string" ? params.location : "";
  if (!date || !location) notFound();
  const href=dailyStockInHref(date,location);
  const group=stockOperationHistory().find(row=>row.href===href);
  if (!group?.receipts) notFound();

  const recorded=new Map(recordedReceipts().map(receipt=>[`/admin/stock/in/${receipt.id}`,receipt]));
  const db=staffDb();
  const lines=group.receipts.flatMap((original):ReceiptDetailLine[]=>{
    const receipt=recorded.get(original.href);
    if (receipt) return receipt.lines;
    const id=original.href.slice("/admin/stock/in/".length);
    return original.items.flatMap((item):ReceiptDetailLine[]=>{
      const base={index:0,date,location,model:item.name,author:"",remarks:"",sources:[],
        edit:undefined,editHref:original.href+"?edit=1#receipt-editor",editLabel:"Edit receipt"};
      if (!item.range) return [{...base,fields:{},category:"",laptop:false,
        identifiers:item.reference ? [item.reference] : [],quantity:item.quantity ?? null}];
      const details=db.prepare("SELECT specifications,supplier,purchase_reference,cost_paise FROM workspace_laptop_receipts WHERE id=?").get(id);
      const fields=JSON.parse(String(details?.specifications ?? "{}")) as Record<string,string>;
      const tokens=db.prepare("SELECT token FROM workspace_laptop_receipt_units WHERE receipt_id=? ORDER BY CAST(token AS INTEGER)").all(id) as {token:string}[];
      return (tokens.length ? tokens.map(({token})=>({identifiers:[token],quantity:1})) : [{identifiers:[],quantity:item.quantity??null}])
        .map(({identifiers,quantity})=>({...base,fields:{...fields,
          Supplier:String(details?.supplier ?? ""), "Purchase Reference":String(details?.purchase_reference ?? ""),
          "Unit Purchase Cost (INR)":details?.cost_paise==null?"":String(Number(details.cost_paise)/100),
        },category:"Laptop",laptop:true,identifiers,quantity}));
    });
  }).map((line,index)=>({...line,index}));
  const unique=(values:string[])=>[...new Set(values.filter(Boolean))].join(" / ");
  const receipt={
    id:"day",number:group.reference,date,location,category:unique(lines.map(line=>line.category)),model:unique(lines.map(line=>line.model)),
    author:unique(lines.map(line=>line.author)),quantity:lines.every(line=>line.quantity!==null)?lines.reduce((sum,line)=>sum+(line.quantity??0),0):null,
    first:null,last:null,product:null,identifiers:[...new Set(lines.flatMap(line=>line.identifiers))],lines,
  };
  return <RecordedReceiptDetails receipt={receipt} business={owner.business} href={href} tab={params.tab} deletable={group.receipts.filter(original=>original.reversible)} manageDeletion={params.delete==="1"}/>;
}
