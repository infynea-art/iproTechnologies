import { stockReceiptBatchHref } from "@/lib/stock-receipt-references.mjs";
import { canViewFullWorkspace,canUseLocation,hasWorkspacePermission } from "@/lib/workspace-policy.mjs";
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
  if(!hasWorkspacePermission(owner,"Stock Operations","View"))notFound();

  const params=await searchParams;
  const batch=typeof params.batch==="string"?params.batch:"";
  if(batch ? !hasWorkspacePermission(owner,"Sensitive","Finance & Account Balances") : !canViewFullWorkspace(owner)) notFound();
  const requestedDate=typeof params.date==="string" ? parseDisplayDate(displayDate(params.date)) : "";
  const requestedLocation=typeof params.location==="string" ? params.location : "";
  const href=batch?stockReceiptBatchHref(batch):dailyStockInHref(requestedDate,requestedLocation);
  const group=stockOperationHistory().find(row=>row.href===href);
  if(!group?.receipts||!group.receipts.every(receipt=>canUseLocation(owner,receipt.route)))notFound();
  const {date,route:location}=group;

  const recorded=new Map(recordedReceipts().map(receipt=>[`/admin/stock/in/${receipt.id}`,receipt]));
  const db=staffDb();
  const lines=group.receipts.flatMap((original):ReceiptDetailLine[]=>{
    const receipt=recorded.get(original.href);
    if (receipt) return receipt.lines.map(line=>({...line,receiptId:receipt.id,sourceIndex:line.index}));
    const id=original.href.slice("/admin/stock/in/".length);
    return original.items.flatMap((item):ReceiptDetailLine[]=>{
      const base={index:0,date:original.date,location:original.route,model:item.name,author:"",remarks:"",sources:[],detailEdit:undefined,
        edit:undefined,editHref:original.href+"?edit=1#receipt-editor",editLabel:"Edit receipt"};
      if (item.kind!=="laptop") return [{...base,fields:{},category:"",laptop:false,
        identifiers:item.reference ? [item.reference] : [],quantity:item.quantity ?? null}];
      const details=db.prepare("SELECT specifications,supplier,purchase_reference,cost_paise,remarks FROM workspace_laptop_receipts WHERE id=?").get(id);
      const fields=JSON.parse(String(details?.specifications ?? "{}")) as Record<string,string>;
      const units=db.prepare(`SELECT u.token,u.serial,u.remarks FROM workspace_laptop_receipt_units line
        JOIN inventory_units u ON u.token=line.token WHERE line.receipt_id=? ORDER BY CAST(u.token AS INTEGER)`).all(id) as
        {token:string;serial:string;remarks:string}[];
      const receiptRemarks=String(details?.remarks??"");
      return (units.length ? units.map(unit=>({identifiers:[unit.token],quantity:1,serial:unit.serial,remarks:unit.remarks||receiptRemarks})) :
        [{identifiers:[],quantity:item.quantity??null,serial:"",remarks:receiptRemarks}])
        .map(({identifiers,quantity,serial,remarks})=>({...base,remarks,fields:{...fields,"Serial Number":serial,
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
  return <RecordedReceiptDetails receipt={receipt} business={owner.business} href={href} tab={params.tab} corrected={params.corrected==="1"} deletable={group.receipts.filter(original=>original.reversible)} manageDeletion={params.delete==="1"} editing={params.edit==="1"} canEdit={hasWorkspacePermission(owner,"Stock Operations","Edit")&&hasWorkspacePermission(owner,"Sensitive","Historical Transaction Corrections")} canDelete={hasWorkspacePermission(owner,"Stock Operations","Reverse")}/>;
}
