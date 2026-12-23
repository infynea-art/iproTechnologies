import { staffDb } from "./staff-db.mjs";
import { inventoryUnits,inventoryUrl } from "./workspace-inventory";
import { quantityProducts } from "./quantity-receipts.mjs";
import { salePaymentAccounts } from "./workspace-sales.mjs";
import { locationSettings,policyTable } from "./workspace-policy.mjs";
import { financeEntries } from "./workspace-finance";
import { reconciliations } from "./account-ledger";

type Audit={id:string;time:number;employee:string;module:string;action:string;reference:string;previous:string|null;updated:string|null;reason:string};
type AuditSource=readonly [table:string,sql:string];
const auditSources:AuditSource[]=[
  ["workspace_admin_audit",`SELECT 'admin-'||a.id AS id,a.occurred_at AS time,u.name AS employee,a.module,a.action,a.reference,a.previous,a.updated,a.reason
    FROM workspace_admin_audit a JOIN workspace_users u ON u.id=a.actor`],
  ["workspace_auth_events",`SELECT 'auth-'||a.id AS id,a.occurred_at AS time,coalesce(u.name,'Workspace') AS employee,'Security' AS module,
    a.action,'Employee '||a.user_id AS reference,NULL AS previous,NULL AS updated,'' AS reason FROM workspace_auth_events a LEFT JOIN workspace_users u ON u.id=a.user_id`],
  ["workspace_inventory_audit",`SELECT 'inventory-'||a.id AS id,a.changed_at AS time,u.name AS employee,'Inventory' AS module,a.action,
    a.token AS reference,a.previous,a.updated,a.reason FROM workspace_inventory_audit a JOIN workspace_users u ON u.id=a.actor`],
  ["workspace_account_entry_audit",`SELECT 'ledger-'||a.request AS id,a.date AS time,u.name AS employee,'Finance' AS module,a.action,
    a.entry_id AS reference,a.previous,a.updated,a.reason FROM workspace_account_entry_audit a JOIN workspace_users u ON u.id=a.owner`],
  ["workspace_transfers",`SELECT 'transfer-'||t.id AS id,t.dispatched_at AS time,u.name AS employee,'Stock Operations' AS module,
    t.purpose AS action,'Move '||t.id AS reference,t.source AS previous,t.destination AS updated,'' AS reason
    FROM workspace_transfers t JOIN workspace_users u ON u.id=t.created_by`],
  ["workspace_sales",`SELECT 'sale-'||s.id AS id,s.posted_at AS time,u.name AS employee,'Sales' AS module,
    'Confirm sale' AS action,'SALE-'||s.id AS reference,NULL AS previous,CAST(s.total/100.0 AS TEXT) AS updated,'' AS reason
    FROM workspace_sales s JOIN workspace_users u ON u.id=s.seller_id`],
  ["workspace_laptop_receipts",`SELECT 'stock-in-'||r.id AS id,r.received_at AS time,u.name AS employee,'Stock Operations' AS module,
    'Confirm laptop receipt' AS action,r.id AS reference,NULL AS previous,json_object('location',r.location,'quantity',r.quantity,'first',r.first_token,'last',r.last_token) AS updated,'' AS reason
    FROM workspace_laptop_receipts r JOIN workspace_users u ON u.id=r.owner_id`],
  ["workspace_quantity_receipts",`SELECT 'quantity-in-'||r.id AS id,r.received_at AS time,u.name AS employee,'Stock Operations' AS module,
    'Confirm product receipt' AS action,r.id AS reference,NULL AS previous,json_object('location',r.location,'quantity',r.quantity,'product',r.product_id) AS updated,'' AS reason
    FROM workspace_quantity_receipts r JOIN workspace_users u ON u.id=r.owner_id`],
  ["workspace_receipt_corrections",`SELECT 'receipt-edit-'||r.id AS id,r.corrected_at AS time,u.name AS employee,'Stock Operations' AS module,
    'Correct stock receipt' AS action,r.receipt_id AS reference,json_object('date',r.previous_date,'remarks',r.previous_remarks) AS previous,
    json_object('date',r.next_date,'remarks',r.next_remarks) AS updated,r.reason
    FROM workspace_receipt_corrections r JOIN workspace_users u ON u.id=r.owner_id`],
  ["workspace_import_batches",`SELECT 'import-'||i.id AS id,i.approved_at AS time,u.name AS employee,'Imports' AS module,
    'Approve workbook' AS action,i.label AS reference,NULL AS previous,NULL AS updated,'' AS reason
    FROM workspace_import_batches i JOIN workspace_users u ON u.id=i.approved_by WHERE i.approved_at IS NOT NULL`],
  ["workspace_replacements",`SELECT 'return-'||r.id AS id,unixepoch(r.occurred_on) AS time,u.name AS employee,'Returns & Replacements' AS module,
    CASE WHEN r.replacement_sale_id IS NOT NULL THEN 'Confirm replacement' ELSE 'Confirm refund' END AS action,
    'SALE-'||r.original_sale_id AS reference,NULL AS previous,json_object('returnedToken',r.token,'credit',r.credit,'applied',r.applied) AS updated,r.reason
    FROM workspace_replacements r JOIN workspace_users u ON u.id=r.actor`],
  ["workspace_component_moves",`SELECT 'component-'||c.id AS id,c.recorded_at AS time,u.name AS employee,'Components' AS module,
    json_extract(c.input,'$.action') AS action,c.id AS reference,NULL AS previous,c.entries AS updated,
    coalesce(c.reversal_reason,json_extract(c.input,'$.reason'),'') AS reason FROM workspace_component_moves c JOIN workspace_users u ON u.id=c.owner_id`],
  ["workspace_purchase_payments",`SELECT 'purchase-'||p.receipt_id AS id,unixepoch(p.date) AS time,u.name AS employee,'Finance' AS module,
    'Record supplier payment' AS action,p.receipt_id AS reference,NULL AS previous,CAST(p.amount/100.0 AS TEXT) AS updated,'' AS reason
    FROM workspace_purchase_payments p JOIN workspace_users u ON u.id=p.owner`],
  ["workspace_sale_payment_corrections",`SELECT 'sale-payment-'||p.id AS id,p.corrected_at AS time,u.name AS employee,'Finance' AS module,
    'Correct sale payment' AS action,'SALE-'||p.sale_id AS reference,p.previous,p.updated,p.reason
    FROM workspace_sale_payment_corrections p JOIN workspace_users u ON u.id=p.corrected_by`],
  ["workspace_service_events",`SELECT 'service-'||e.id AS id,json_extract(e.payload,'$.at')/1000 AS time,u.name AS employee,'Service & QC' AS module,
    json_extract(e.payload,'$.action') AS action,e.job_id AS reference,NULL AS previous,NULL AS updated,
    coalesce(json_extract(e.payload,'$.detail.reason'),'') AS reason
    FROM workspace_service_events e JOIN workspace_users u ON u.id=e.actor_id`],
];

export function adminAuditRows() {
  const result:Audit[]=[];
  for(const [table,sql] of auditSources)if(policyTable(table))result.push(...staffDb().prepare(sql).all() as Audit[]);
  return result.sort((a,b)=>b.time-a.time||b.id.localeCompare(a.id,undefined,{numeric:true}));
}

type Issue={key:string;type:string;record:string;detail:string;href:string};

export function reconciliationIssues():Issue[] {
  const units=inventoryUnits();
  const locations=new Set(locationSettings().map(({stockName})=>stockName));
  const issues:Issue[]=[];
  const serials=new Map<string,typeof units>();
  for(const unit of units) {
    const serial=unit.serial.trim().toLowerCase();
    if(serial&&serial!=="-") {
      const list=serials.get(serial)??[];
      list.push(unit);serials.set(serial,list);
    }
    if(unit.location&&unit.site==="Unverified location"&&!locations.has(unit.location))issues.push({
      key:"location-"+unit.token,type:"Incorrect location",record:"Token "+unit.token,detail:unit.location,href:inventoryUrl({token:unit.token}),
    });
  }
  for(const [serial,matching] of serials)if(matching.length>1)for(const unit of matching)issues.push({
    key:"serial-"+unit.token,type:"Duplicate serial number",record:"Token "+unit.token,
    detail:`${serial} also appears on ${matching.filter((item)=>item.token!==unit.token).map((item)=>item.token).join(", ")}`,
    href:inventoryUrl({token:unit.token}),
  });
  for(const product of quantityProducts()) {
    for(const [bucket,balances] of [[product.serviceHold?"Service":"Usable",product.balances],["Faulty",product.faulty],["Reserved",product.reserved],["In repair",product.repair]] as const) {
      for(const [site,count] of Object.entries(balances))if(count<0)issues.push({
        key:[product.id,site,bucket].join("-"),type:"Negative stock",record:product.name,
        detail:`${bucket} at ${site}: ${count}`,href:inventoryUrl({product:product.id}),
      });
    }
  }
  for(const account of salePaymentAccounts(true)) {
    const latest=reconciliations(account.id)[0];
    if(latest&&latest.recorded!==latest.actual)issues.push({key:"account-"+account.id,type:"Payment discrepancy",record:account.name,
      detail:`Recorded and verified balances differ by ₹${((latest.actual-latest.recorded)/100).toLocaleString("en-IN")} on ${latest.date}`,
      href:`/admin/administration/payments/${account.id}`,
    });
  }
  for(const entry of financeEntries())if(!entry.reference&&!entry.href&&["expense","receipt","transfer"].includes(entry.kind))issues.push({
    key:"reference-"+entry.key,type:"Missing transaction reference",record:entry.label,detail:entry.description,
    href:`/admin/administration/payments/${entry.account}?month=${entry.date.slice(0,7)}`,
  });
  if(policyTable("workspace_laptop_receipt_units")) {
    const mismatches=staffDb().prepare(`
      SELECT r.id,r.quantity,count(i.token) AS tokens FROM workspace_laptop_receipts r LEFT JOIN workspace_laptop_receipt_units i
        ON i.receipt_id=r.id WHERE r.id NOT IN (
          SELECT r2.id FROM workspace_laptop_receipts r2 JOIN workspace_laptop_receipt_units u2 ON u2.receipt_id=r2.id
          JOIN inventory_units n ON n.token=u2.token WHERE n.status='Receipt voided')
      GROUP BY r.id HAVING r.quantity<>count(i.token)
    `).all() as {id:string;quantity:number;tokens:number}[];
    for(const row of mismatches)issues.push({key:"in-"+row.id,type:"Inventory mismatch",record:"Laptop receipt",
      detail:`Receipt quantity ${row.quantity}, linked tokens ${row.tokens}`,href:`/admin/stock/in/${row.id}`});
  }
  return issues;
}
