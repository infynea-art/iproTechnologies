import { staffDb } from "./staff-db.mjs";
import { saleTableExists } from "./workspace-sales.mjs";
import { amountLabel,simplePayment,type DisplayPayment } from "./record-display";

export function paymentDisplayLookup(batch?:string) {
  const result=new Map<string,DisplayPayment[]>();
  if(!saleTableExists("workspace_import_rows")||!saleTableExists("workspace_import_batches"))return result;
  const rows=staffDb().prepare(`SELECT r.batch_id,r.normalized FROM workspace_import_rows r
    JOIN workspace_import_batches b ON b.id=r.batch_id
    WHERE b.approved_at IS NOT NULL AND r.sheet='Sale Payments' AND r.kind='reference' ${batch?"AND r.batch_id=?":""}
    ORDER BY r.source_row`).all(...(batch?[batch]:[]));
  for(const row of rows) {
    const data=JSON.parse(String(row.normalized)) as Record<string,string>;
    const reference=data["Sale Ref"];
    if(!reference)continue;
    const key=String(row.batch_id)+":"+reference;
    const payments=result.get(key)??[];
    const account=String(data["Receiving Account"]??"").trim();
    const amount=amountLabel(data["Actual Amount (INR)"]);
    if(account&&amount)payments.push({account,amount});
    result.set(key,payments);
  }
  return result;
}

export function recordPayments(lookup:Map<string,DisplayPayment[]>,batch:string,data:Record<string,unknown>) {
  const key=batch+":"+String(data.Reference||data["Sale Ref"]||data["Transaction Reference"]||"");
  return lookup.get(key)??simplePayment(data["Payment Details"]);
}
