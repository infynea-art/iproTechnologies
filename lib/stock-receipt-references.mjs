import { createHash } from "node:crypto";
import { assignDocumentReference,documentReferences } from "./workspace-policy.mjs";
import { staffDb } from "./staff-db.mjs";

export function postedStockReceipts() {
  const db = staffDb();
  const exists = db.prepare("SELECT 1 FROM sqlite_master WHERE name=? AND type='table'");
  const sources = ["workspace_laptop_receipts","workspace_quantity_receipts"].filter((table) => exists.get(table));
  if(!sources.length)return [];
  const sequence=exists.get("workspace_stock_receipt_numbers")
    ? new Map(db.prepare("SELECT receipt_id,number FROM workspace_stock_receipt_numbers").all().map(row=>[row.receipt_id,Number(row.number)]))
    : new Map();
  const rows=/** @type {{id:string,received_at:number}[]} */ (db.prepare(
    sources.map((table) => `SELECT id,received_at FROM ${table}`).join(" UNION ALL ")
  ).all());
  return rows.sort((a,b)=>a.received_at-b.received_at||
    (sequence.get(a.id)??Number.MAX_SAFE_INTEGER)-(sequence.get(b.id)??Number.MAX_SAFE_INTEGER)||
    a.id.localeCompare(b.id,"en",{numeric:true}));
}

/** @param {string} id */
export function registerStockReceipt(id) {
  const db = staffDb();
  db.exec(`CREATE TABLE IF NOT EXISTS workspace_stock_receipt_numbers (
    number INTEGER PRIMARY KEY, receipt_id TEXT UNIQUE NOT NULL
  )`);
  const insert = db.prepare("INSERT OR IGNORE INTO workspace_stock_receipt_numbers (receipt_id) VALUES (?)");
  for (const receipt of postedStockReceipts()) insert.run(receipt.id);
  insert.run(id);
  const number=Number(db.prepare("SELECT number FROM workspace_stock_receipt_numbers WHERE receipt_id=?").get(id)?.number);
  assignDocumentReference("stockIn",id,"IN",number);
}

export function stockReceiptNumbers() {
  const db = staffDb();
  const hasNumbers = db.prepare("SELECT 1 FROM sqlite_master WHERE name='workspace_stock_receipt_numbers' AND type='table'").get();
  const numbers = hasNumbers ? /** @type {{receipt_id:string,number:number}[]} */ (
    db.prepare("SELECT receipt_id,number FROM workspace_stock_receipt_numbers").all()
  ) : [];
  const map = new Map(numbers.map(({receipt_id,number}) => [receipt_id,number]));
  let next = numbers.reduce((max, row) => Math.max(max,row.number),0);
  for (const {id} of postedStockReceipts()) if (!map.has(id)) map.set(id,++next);
  const custom=documentReferences("stockIn");
  return new Map([...map].map(([id, number]) => [id,custom.get(id)??`IN-${String(number).padStart(3,"0")}`]));
}

/** @param {string} id */
export function stockReceiptVoided(id) {
  const db = staffDb();
  return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE name='workspace_stock_receipt_voids' AND type='table'").get() &&
    db.prepare("SELECT 1 FROM workspace_stock_receipt_voids WHERE receipt_id=?").get(id));
}

/** @param {string} batch @param {number} index */
export function stockReceiptPartId(batch,index) {
  const hash=createHash("sha256").update(`${batch}:${index}`).digest("hex");
  return `${hash.slice(0,8)}-${hash.slice(8,12)}-${hash.slice(12,16)}-${hash.slice(16,20)}-${hash.slice(20,32)}`;
}

/** @param {string} batch */
export function stockReceiptBatchHref(batch) {
  return "/admin/stock/in/day?"+new URLSearchParams({batch});
}

/** @param {string[]} ids */
export function registerStockReceiptBatch(ids) {
  const db=staffDb();
  db.exec(`CREATE TABLE IF NOT EXISTS workspace_stock_receipt_batches (
    receipt_id TEXT PRIMARY KEY, batch_id TEXT NOT NULL
  )`);
  const store=db.prepare("INSERT OR IGNORE INTO workspace_stock_receipt_batches VALUES (?,?)");
  for(const id of ids)store.run(id,ids.at(-1));
}

export function stockReceiptBatches() {
  const db=staffDb();
  const exists=db.prepare("SELECT 1 FROM sqlite_master WHERE name=? AND type='table'");
  const batches=new Map(exists.get("workspace_stock_receipt_batches")?
    db.prepare("SELECT receipt_id,batch_id FROM workspace_stock_receipt_batches").all()
      .map(row=>[String(row.receipt_id),String(row.batch_id)]):[]);
  if(!exists.get("workspace_laptop_receipts"))return batches;
  const ids=new Set(db.prepare("SELECT id FROM workspace_laptop_receipts").all().map(row=>String(row.id)));
  // Earlier multi-model submissions used deterministic child IDs without storing a batch link.
  for(const id of ids){
    if(batches.has(id)||!ids.has(stockReceiptPartId(id,0)))continue;
    batches.set(id,id);
    for(let index=0;;index++){
      const part=stockReceiptPartId(id,index);
      if(!ids.has(part)||batches.has(part))break;
      batches.set(part,id);
    }
  }
  return batches;
}
