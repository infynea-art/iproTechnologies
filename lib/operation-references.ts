import { operationDate } from "./date-format";
import { recordedMoves } from "./recorded-moves";
import { recordedReceipts } from "./recorded-receipts";
import { staffDb } from "./staff-db.mjs";
import { transferTable } from "./stock-transfers.mjs";
import { postedStockReceipts,stockReceiptBatches,stockReceiptBatchHref } from "./stock-receipt-references.mjs";

export const operationLabels = new Map([
  ["Stock Move","Stock Move"],["Stock IN","Stock IN"],
  ["Service Stock Move","Service Stock Move"],["Service Move","Service Move Others"],
]);

const prefixes = new Map([
  ["Sale","SALE"],["Stock IN","IN"],["Stock Move","MOVE"],
  ["Service Stock Move","S_MOVE"],["Service Move","S_MOVE_O"],
]);

export function operationNumber(purpose:string, index:number) {
  return `${prefixes.get(purpose) ?? "MOVE"} - ${index}`;
}

export const referenceSearch = (value:string) => value.toLowerCase().replace(/\s*-\s*/g,"-");

export function recordedStockInGroup(receipt:ReturnType<typeof recordedReceipts>[number]) {
  const {date,location}=receipt;
  return date&&location&&receipt.lines.every(line=>line.date===date&&line.location===location)
    ? JSON.stringify([date,location]):undefined;
}

export function stockInReferences() {
  const references=new Map<string,string>();
  const groups=new Map<string,string>();
  let count=0;
  const recorded=recordedReceipts().sort((a,b)=>operationDate(a.date).localeCompare(operationDate(b.date))||
    a.id.localeCompare(b.id,"en",{numeric:true}));
  for(const receipt of recorded){
    const group=recordedStockInGroup(receipt);
    let number=group?groups.get(group):undefined;
    if(!number){
      number=operationNumber("Stock IN",++count);
      if(group)groups.set(group,number);
    }
    references.set(`/admin/stock/in/${receipt.id}`,number);
  }
  const batches=stockReceiptBatches();
  for(const receipt of postedStockReceipts()){
    const batch=batches.get(receipt.id);
    const batchHref=batch?stockReceiptBatchHref(batch):undefined;
    const number=(batchHref&&references.get(batchHref))||operationNumber("Stock IN",++count);
    references.set(`/admin/stock/in/${receipt.id}`,number);
    if(batchHref)references.set(batchHref,number);
  }
  return references;
}

export function stockOperationReferences() {
  const db = staffDb();
  const native = transferTable("workspace_transfers") ? db.prepare(`
    SELECT id,purpose,source,destination,departed_on AS date,dispatched_at AS posted
    FROM workspace_transfers
  `).all() as {id:number;purpose:string;source:string;destination:string;date:string;posted:number}[] : [];
  const rows = [
    ...recordedMoves().map(row=>({href:`/admin/transfers/${row.key}`,date:operationDate(row.date),purpose:row.purpose}))
      .sort((a,b)=>a.date.localeCompare(b.date)||a.href.localeCompare(b.href,"en",{numeric:true})),
    ...native.sort((a,b)=>a.posted-b.posted||a.id-b.id).map(row=>({href:`/admin/transfers/${row.id}`,
      purpose:row.purpose === "Service Move" && row.source !== row.destination ? "Service Stock Move" : row.purpose})),
  ];
  const counters = new Map<string,number>();
  const references = stockInReferences();
  for (const row of rows) {
    const index = (counters.get(row.purpose) ?? 0)+1;
    counters.set(row.purpose,index);
    references.set(row.href,operationNumber(row.purpose,index));
  }
  return references;
}
