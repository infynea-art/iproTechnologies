import { assignDocumentReference,documentReferences } from "./workspace-policy.mjs";
import { staffDb } from "./staff-db.mjs";

function postedReceipts() {
  const db = staffDb();
  const exists = db.prepare("SELECT 1 FROM sqlite_master WHERE name=? AND type='table'");
  const sources = ["workspace_laptop_receipts","workspace_quantity_receipts"].filter((table) => exists.get(table));
  return sources.length > 0 ? /** @type {{id:string}[]} */ (db.prepare(
    sources.map((table) => `SELECT id,received_at FROM ${table}`).join(" UNION ALL ") + " ORDER BY received_at,id"
  ).all()) : [];
}

/** @param {string} id */
export function registerStockReceipt(id) {
  const db = staffDb();
  db.exec(`CREATE TABLE IF NOT EXISTS workspace_stock_receipt_numbers (
    number INTEGER PRIMARY KEY, receipt_id TEXT UNIQUE NOT NULL
  )`);
  const insert = db.prepare("INSERT OR IGNORE INTO workspace_stock_receipt_numbers (receipt_id) VALUES (?)");
  for (const receipt of postedReceipts()) insert.run(receipt.id);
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
  for (const {id} of postedReceipts()) if (!map.has(id)) map.set(id,++next);
  const custom=documentReferences("stockIn");
  return new Map([...map].map(([id, number]) => [id,custom.get(id)??`IN-${String(number).padStart(3,"0")}`]));
}

/** @param {string} id */
export function stockReceiptVoided(id) {
  const db = staffDb();
  return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE name='workspace_stock_receipt_voids' AND type='table'").get() &&
    db.prepare("SELECT 1 FROM workspace_stock_receipt_voids WHERE receipt_id=?").get(id));
}
