import { operationDate } from "./date-format";
import { recordedMoves } from "./recorded-moves";
import { recordedReceipts } from "./recorded-receipts";
import { staffDb } from "./staff-db.mjs";
import { transferTable } from "./stock-transfers.mjs";
import { stockReceiptHistory } from "./quantity-receipts.mjs";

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

export function stockOperationReferences() {
  const db = staffDb();
  const native = transferTable("workspace_transfers") ? db.prepare(`
    SELECT id,purpose,source,destination,departed_on AS date,dispatched_at AS posted
    FROM workspace_transfers WHERE status<>'Cancelled'
  `).all() as {id:number;purpose:string;source:string;destination:string;date:string;posted:number}[] : [];
  const receipts = stockReceiptHistory(-1) as {id:string;date:string;posted:number}[];
  const rows = [
    ...native.map(row=>({href:`/admin/transfers/${row.id}`,date:operationDate(row.date),posted:row.posted,
      purpose:row.purpose === "Service Move" && row.source !== row.destination ? "Service Stock Move" : row.purpose})),
    ...recordedMoves().map(row=>({href:`/admin/transfers/${row.key}`,date:operationDate(row.date),posted:0,purpose:row.purpose})),
    ...receipts.map(row=>({href:`/admin/stock/in/${row.id}`,date:operationDate(row.date),posted:row.posted,purpose:"Stock IN"})),
    ...recordedReceipts().map(row=>({href:`/admin/stock/in/${row.id}`,date:operationDate(row.date),posted:0,purpose:"Stock IN"})),
  ].sort((a,b)=>Number(Boolean(a.date))-Number(Boolean(b.date)) || a.date.localeCompare(b.date) || a.posted-b.posted ||
    a.href.localeCompare(b.href,"en",{numeric:true}));
  const counters = new Map<string,number>();
  const references = new Map<string,string>();
  for (const row of rows) {
    const index = (counters.get(row.purpose) ?? 0)+1;
    counters.set(row.purpose,index);
    references.set(row.href,operationNumber(row.purpose,index));
  }
  return references;
}
