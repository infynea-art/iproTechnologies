import { assignDocumentReference } from "./workspace-policy.mjs";
import { staffDb } from "./staff-db.mjs";

/** @param {string} id */
export function stockPurchasePayment(id) {
  const db=staffDb();
  if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='workspace_purchase_payments'").get())return undefined;
  return db.prepare("SELECT * FROM workspace_purchase_payments WHERE receipt_id=?").get(id);
}

/** @param {string} id @param {number} owner @param {{account:number;amount:number;date:string;location:string;reference:string}} payment */
export function recordStockPurchasePayment(id,owner,payment) {
  const db=staffDb();
  db.exec(`CREATE TABLE IF NOT EXISTS workspace_purchase_payments (
    receipt_id TEXT PRIMARY KEY, owner INTEGER NOT NULL REFERENCES workspace_users(id),
    account INTEGER NOT NULL REFERENCES workspace_payment_accounts(id),
    amount INTEGER NOT NULL CHECK(amount>0), date TEXT NOT NULL, location TEXT NOT NULL, reference TEXT NOT NULL,
    reversed_on TEXT, reversed_by INTEGER REFERENCES workspace_users(id), reversal_reason TEXT
  )`);
  db.prepare("INSERT INTO workspace_purchase_payments (receipt_id,owner,account,amount,date,location,reference) VALUES (?,?,?,?,?,?,?)")
    .run(id,owner,payment.account,payment.amount,payment.date,payment.location,payment.reference);
  assignDocumentReference("purchase",id,"PUR");
}
