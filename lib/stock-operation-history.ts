import { cleanLaptopRemarks } from "./laptop-remarks.mjs";
import { transportMethodLabel } from "@/lib/record-display";
import { stockReceiptBatches,stockReceiptBatchHref } from "./stock-receipt-references.mjs";
import { operationDate } from "./date-format";
import type { HistoryItem } from "@/app/admin/components/history-items";
import type { HistoryRow } from "@/app/admin/stock/in/receipt-history";
import { workspaceRecordLink } from "./data-checks";
import { operationLabels, recordedStockInGroup, stockOperationReferences } from "./operation-references";
import { stockReceiptHistory } from "./quantity-receipts.mjs";
import { recordedMoves } from "./recorded-moves";
import { recordedReceipts, receiptSourceNotes } from "./recorded-receipts";
import { locationLabel } from "./service-workflow";
import { staffDb } from "./staff-db.mjs";
import { stockItemsWhatsAppMessage,transferWhatsAppMessage } from "./transfer-whatsapp";
import { transferTable } from "./stock-transfers.mjs";

const historyPath="/admin/transfers";

export function dailyStockInHref(date:string,location:string) {
  return "/admin/stock/in/day?"+new URLSearchParams({date,location});
}

type Move = {id:number;date:string;posted:number;purpose:string;status:string;source:string;destination:string;issue:string|null;method:string|null;carrier:string|null;issuesByToken:number|null};
type TransferLine = {purpose:string;transfer_id:number;stock_id:string;kind:string;category:string;sent:number;faulty:number;snapshot:string};
type Operation = {
  reference:string; date:string; posted:number; purpose:string; route:string; href:string;
  items:(HistoryItem & {fields?:Record<string,string>;issues?:string[];category?:string;remarks?:string})[]; notes?:string; recorded?:true; editHref?:string;
  canGroup?:boolean; receipts?:Operation[]; reversible?:boolean;
};

function operations():Operation[] {
  const hasTransfers=transferTable("workspace_transfers");
  const db=staffDb();
  const moves=hasTransfers ? db.prepare(`
    SELECT id,departed_on AS date,dispatched_at AS posted,purpose,status,source,destination,
      json_extract(dispatch,'$.issue') AS issue,json_extract(dispatch,'$.sentThrough') AS method,
      json_extract(dispatch,'$.carrier') AS carrier,json_extract(dispatch,'$.issuesByToken') AS issuesByToken
    FROM workspace_transfers WHERE status<>'Cancelled'
  `).all() as Move[] : [];
  const itemsByMove=new Map<number,Operation["items"]>();
  if(hasTransfers) {
    const lines=db.prepare(`
      SELECT t.purpose,i.transfer_id,i.stock_id,i.kind,i.category,i.sent,i.faulty,i.snapshot
      FROM workspace_transfer_items i JOIN workspace_transfers t ON t.id=i.transfer_id
      WHERE t.status<>'Cancelled' ORDER BY i.transfer_id,i.line
    `).all() as TransferLine[];
    for(const line of lines) {
      const snapshot=JSON.parse(line.snapshot) as {name?:string;fields?:Record<string,string>;issues?:string[];remarks?:string;movingService?:boolean};
      const items=itemsByMove.get(line.transfer_id)??[];
      items.push({
        reference:line.stock_id,kind:line.kind,quantity:line.sent,faulty:Boolean(line.faulty),fields:snapshot.fields,issues:line.kind==="laptop"?snapshot.issues?.map(issue=>
          cleanLaptopRemarks(issue,!/^service/i.test(line.purpose)&&!snapshot.movingService)).filter(Boolean):snapshot.issues,
        category:line.category,remarks:line.kind==="laptop"?cleanLaptopRemarks(snapshot.remarks,true):snapshot.remarks,
        name:snapshot.name||[snapshot.fields?.Brand,snapshot.fields?.Model].filter(Boolean).join(" "),
      });
      itemsByMove.set(line.transfer_id,items);
    }
  }
  const numbers=stockOperationReferences();
  const receipts=stockReceiptHistory(-1) as (Omit<HistoryRow,"number">&{posted:number;brand?:string;supplier?:string;remarks?:string;specifications?:string})[];
  const tokens=new Map<string,string[]>();
  if(transferTable("workspace_laptop_receipt_units"))for(const row of db.prepare(
    "SELECT receipt_id,token FROM workspace_laptop_receipt_units ORDER BY CAST(token AS INTEGER)"
  ).all() as {receipt_id:string;token:string}[]){
    const list=tokens.get(row.receipt_id)??[];
    list.push(row.token);
    tokens.set(row.receipt_id,list);
  }
  return [
    ...moves.map((move)=>({
      reference:numbers.get(`${historyPath}/${move.id}`)??String(move.id),date:operationDate(move.date),posted:move.posted,purpose:move.purpose==="Service Move"&&move.source!==move.destination?"Service Stock Move":move.purpose,
      route:move.source===move.destination?locationLabel(move.source):`${locationLabel(move.source)} → ${locationLabel(move.destination)}`,
      href:`${historyPath}/${move.id}`,reversible:move.status==="Received",items:itemsByMove.get(move.id)??[],notes:[move.issuesByToken?undefined:cleanLaptopRemarks(move.issue,!/^service/i.test(move.purpose)),transportMethodLabel(move.method),move.carrier].filter(Boolean).join(" · "),
    })),
    ...recordedMoves().map((move):Operation => ({
      reference:numbers.get(`${historyPath}/${move.key}`)??move.reference,date:operationDate(move.date),posted:0,purpose:move.purpose,recorded:true,
      route:[move.source,move.destination].filter(Boolean).join(" → "),href:`${historyPath}/${move.key}`,
      items:move.items,notes:move.notes,editHref:move.edit ? workspaceRecordLink(move.edit) : undefined,
    })),
    ...recordedReceipts().map((receipt):Operation => {
      const href = `/admin/stock/in/${receipt.id}`;
      return {reference:numbers.get(href)??receipt.number,date:operationDate(receipt.date),posted:0,purpose:"Stock IN",route:receipt.location,href,recorded:true,
        notes:[...new Set(receipt.lines.flatMap(line=>line.sources))].join(" · "),
        canGroup:Boolean(recordedStockInGroup(receipt)),
        editHref:receipt.lines.some(line=>line.edit) ? href+"?edit=1#receipt-editor" : undefined,
        items:receipt.lines.map(line => ({reference:line.identifiers.join(", "),identifiers:line.identifiers,name:line.model,quantity:line.quantity,kind:line.laptop?"laptop":"quantity",category:line.category,fields:line.fields}))};
    }),
    ...receipts.map((receipt):Operation=>{
      const range=receipt.first!==null&&receipt.last!==null?[receipt.first,receipt.last] as [number,number]:undefined;
      const identifiers=tokens.get(receipt.id);
      const contiguous=range&&(!identifiers||identifiers.every((token,index)=>Number(token)===range[0]+index));
      const reference=identifiers?.join(", ")??(range ? range[0]===range[1]?String(range[0]):`${range[0]}–${range[1]}` : receipt.product||"");
      return {
        reference:numbers.get(`/admin/stock/in/${receipt.id}`)??receipt.id,date:operationDate(receipt.date),posted:receipt.posted,purpose:"Stock IN",
        route:receipt.location ? locationLabel(receipt.location) : "",reversible:true,
        notes:receiptSourceNotes({supplier:receipt.supplier,remarks:receipt.remarks}).join(" · "),href:`/admin/stock/in/${receipt.id}`,
        items:[{reference,identifiers,name:[receipt.brand,receipt.model].filter(Boolean).join(" "),quantity:receipt.quantity,kind:range?"laptop":"quantity",category:receipt.category,fields:JSON.parse(receipt.specifications??"{}"),range:contiguous?range:undefined}],
      };
    }),
  ].sort((a,b)=>b.date.localeCompare(a.date)||b.posted-a.posted||b.reference.localeCompare(a.reference,"en",{numeric:true}));
}

function combineDailyReceipts(rows:Operation[]) {
  const groups=new Map<string,Operation[]>();
  const keyFor=(row:Operation)=>JSON.stringify([row.date,row.route]);
  for (const row of rows) {
    if (row.purpose!=="Stock IN" || !row.canGroup || !row.date || !row.route) continue;
    const key=keyFor(row);
    const group=groups.get(key)??[];
    group.push(row);
    groups.set(key,group);
  }
  return rows.flatMap(row=>{
    if (row.purpose!=="Stock IN" || !row.canGroup) return [row];
    const receipts=groups.get(keyFor(row));
    if (!receipts || receipts.length<2) return [row];
    if (row!==receipts[0]) return [];
    return [{
      ...row,receipts,href:dailyStockInHref(row.date,row.route),
      notes:[...new Set(receipts.flatMap(receipt=>receipt.notes?.split(" · ") ?? []).filter(Boolean))].join(" · "),
      items:receipts.flatMap(receipt=>receipt.items),
    }];
  });
}

export function stockOperationHistory() {
  const batches=stockReceiptBatches();
  const groups=new Map<string,Operation[]>();
  const rows=combineDailyReceipts(operations());
  for(const row of rows){
    const batch=batches.get(row.href.slice("/admin/stock/in/".length));
    if(!batch||row.purpose!=="Stock IN")continue;
    const group=groups.get(batch)??[];
    group.push(row);
    groups.set(batch,group);
  }
  return rows.flatMap(row=>{
    const batch=row.purpose==="Stock IN"?batches.get(row.href.slice("/admin/stock/in/".length)):undefined;
    const receipts=batch?groups.get(batch):undefined;
    if(!batch||!receipts)return [row];
    if(row!==receipts[0])return [];
    return [{...row,receipts,href:stockReceiptBatchHref(batch),
      items:receipts.flatMap(receipt=>receipt.items),
      notes:[...new Set(receipts.map(receipt=>receipt.notes).filter(Boolean))].join(" · "),
    }];
  });
}

export function stockOperationShareMessage(row:Operation) {
  if(row.purpose!=="Stock IN")return transferWhatsAppMessage(
    `${operationLabels.get(row.purpose) ?? row.purpose} · ${row.reference}`,row.date,[
      ["Route",row.route],["Notes",row.notes],
      ...row.items.flatMap((item):[string,string][]=>item.issues?.length?[[`Token ${item.reference} issues`,item.issues.join(", ")]]:[]),
    ],row.items,
  );
  return stockItemsWhatsAppMessage(`${operationLabels.get(row.purpose) ?? row.purpose} · ${row.reference}`,row.date,[
    ["Receiving location",row.route],["Notes",row.notes],
  ],row.items,"Items received");
}

export function stockOperationActions(row:Operation) {
  if (row.receipts) return {
    editHref:row.receipts.some(receipt=>receipt.reversible || receipt.editHref) ? row.href+"&edit=1#receipt-editor" : undefined,
    deleteHref:row.receipts.some(receipt=>receipt.reversible) ? row.href+"&delete=1#receipt-delete" : undefined,
  };
  const stockIn=row.purpose==="Stock IN";
  return {
    editHref:row.editHref ?? (row.reversible ? row.href+"?edit=1"+(stockIn?"#receipt-editor":"") : undefined),
    deleteHref:row.reversible ? row.href+"?delete=1"+(stockIn?"#receipt-delete":"") : undefined,
  };
}
