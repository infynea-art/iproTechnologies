import { documentReferences } from "./workspace-policy.mjs";
import { accountOpenings } from "./workspace-openings";
import { staffDb, transact } from "./staff-db.mjs";
import { salePaymentAccounts, saleTableExists } from "./workspace-sales.mjs";
import { effectiveEvents } from "./workspace-service";
import { dateToday, type ServiceEvent } from "./service-workflow";
import { displayWorkspaceDay } from "./date-format";
import { accountLedgerRows, transferReference } from "./account-ledger";
import { validDraftId } from "./stock-drafts.mjs";

export type FinanceEntry = {
  key:string; label:string; sequence?:number; description:string; amount:number; date:string; location:string; account:number;
  destination?:number; expected?:number; reference?:string; party?:string; notes?:string; kind:"receipt"|"refund"|"expense"|"transfer"|"closing"|"opening"; href?:string;
};

type ManualKind = "expense"|"transfer"|"closing";
type ManualEntry = {
  id:string; kind:ManualKind; date:string; account:number; destination:number|null;
  amount:number; expected:number|null; notes:string;
};

export function financeEntries():FinanceEntry[] {
  const db=staffDb();
  const entries:FinanceEntry[]=[];
  const payments=documentReferences("payment");
  const refundNumbers=documentReferences("refund");
  const expenseNumbers=documentReferences("expense");
  const purchaseNumbers=documentReferences("purchase");
  if(saleTableExists("workspace_sale_payments")) {
    const replacements=saleTableExists("workspace_replacements");
    const reversals=saleTableExists("workspace_sale_reversal_refunds");
    const rows=db.prepare(`
      SELECT p.sale_id AS sale,p.line,p.account_id AS account,p.method,p.amount,p.received_on AS date,s.location,p.reference,p.remarks,
        json_extract(s.customer_snapshot,'$.name') AS customer,
        ${replacements?"EXISTS (SELECT 1 FROM workspace_replacements r WHERE r.replacement_sale_id=s.id)":"0"} AS exchange
      FROM workspace_sale_payments p JOIN workspace_sales s ON s.id=p.sale_id
      WHERE NOT EXISTS (SELECT 1 FROM workspace_sale_payment_deletions d WHERE d.sale_id=p.sale_id AND d.line=p.line)
        AND (NOT EXISTS (SELECT 1 FROM workspace_sale_voids v WHERE v.sale_id=p.sale_id)
          ${reversals?"OR EXISTS (SELECT 1 FROM workspace_sale_reversal_refunds r WHERE r.sale_id=p.sale_id AND r.line=p.line)":""})
    `).all() as {sale:number;line:number;account:number;method:string;amount:number;date:string;location:string;exchange:number;reference:string;remarks:string;customer:string|null}[];
    for(const row of rows)entries.push({
      ...row,key:`sale-${row.sale}-${row.line}`,kind:"receipt",label:row.exchange?"Replacement Payment":"Sale Payment",
      description:`SALE-${row.sale} · ${row.method}`,reference:[payments.get(row.sale+":"+row.line),`SALE-${row.sale}`,row.reference].filter(Boolean).join(" · "),party:row.customer??undefined,notes:row.remarks,href:`/admin/sales/${row.sale}?tab=payments`,
    });
    const refunds=[
      ...(replacements?db.prepare(`
        SELECT request_id AS key,original_sale_id AS sale,refund_account_id AS account,credit-applied AS amount,occurred_on AS date,location
        FROM workspace_replacements WHERE refund_account_id IS NOT NULL AND credit>applied
      `).all():[]),
      ...(reversals?db.prepare(`
        SELECT 'reversal-'||r.sale_id||'-'||r.line AS key,r.sale_id AS sale,r.account_id AS account,r.amount,r.occurred_on AS date,s.location
        FROM workspace_sale_reversal_refunds r JOIN workspace_sales s ON s.id=r.sale_id
      `).all():[]),
    ] as {key:string;sale:number;account:number;amount:number;date:string;location:string}[];
    for(const row of refunds)entries.push({...row,amount:-row.amount,kind:"refund",label:"Customer Refund",
      description:`SALE-${row.sale} · Return & Refund`,reference:refundNumbers.get(row.key),href:`/admin/sales/${row.sale}?tab=returns`});
  }
  if(saleTableExists("workspace_service_events")) {
    const groups=new Map<string,{location:string;kind:string;events:ServiceEvent[]}>();
    const rows=db.prepare(`
      SELECT e.job_id AS job,e.payload,j.kind,json_extract(j.intake,'$.location') AS location
      FROM workspace_service_events e JOIN workspace_service_jobs j ON j.id=e.job_id
      WHERE j.status<>'Deleted' AND (json_type(e.payload,'$.payments')='array' OR json_extract(e.payload,'$.action')='correct')
      ORDER BY e.rowid
    `).all() as {job:string;payload:string;kind:string;location:string}[];
    for(const row of rows) {
      const group=groups.get(row.job)??{location:row.location,kind:row.kind,events:[]};
      group.events.push(JSON.parse(row.payload) as ServiceEvent);
      groups.set(row.job,group);
    }
    for(const [job,group] of groups)for(const event of effectiveEvents(group.events)) {
      for(const [index,payment] of (event.payments??[]).entries())entries.push({
        key:`service-${event.id}-${index}`,kind:payment.amount<0?"refund":"receipt",label:payment.amount<0?"Service Refund":"Service Payment",
        description:[group.kind,payment.method].filter(Boolean).join(" · "),reference:payment.reference||job,amount:payment.amount,
        date:event.detail.date||displayWorkspaceDay(event.at),location:group.location,account:payment.account,
        href:`/admin/service?job=${encodeURIComponent(job)}&history=1`,
      });
    }
  }
  if(saleTableExists("workspace_finance_entries")) {
    const rows=db.prepare("SELECT * FROM workspace_finance_entries WHERE kind='closing' ORDER BY rowid DESC").all() as ManualEntry[];
    for(const row of rows) {
      entries.push({key:row.id,kind:"closing",date:row.date,
        location:salePaymentAccounts(true).find(({id})=>id===row.account)?.location??"",
        account:row.account,label:"Cash Closing",description:row.notes,amount:row.amount,expected:row.expected??undefined});
    }
  }
  if(saleTableExists("workspace_purchase_payments")) {
    const rows=db.prepare("SELECT * FROM workspace_purchase_payments").all() as {
      receipt_id:string;account:number;amount:number;date:string;location:string;reference:string;reversed_on:string|null;reversal_reason:string|null;
    }[];
    for(const row of rows) {
      const base={account:row.account,location:row.location,reference:[purchaseNumbers.get(row.receipt_id),row.reference].filter(Boolean).join(" · "),href:`/admin/stock/in/${row.receipt_id}#supplier-payment`};
      entries.push({...base,key:`purchase-${row.receipt_id}`,kind:"expense",label:"Supplier Payment",description:"Stock IN purchase",amount:-row.amount,date:row.date});
      if(row.reversed_on)entries.push({...base,key:`purchase-return-${row.receipt_id}`,kind:"expense",label:"Supplier Payment Reversal",description:row.reversal_reason||"",amount:row.amount,date:row.reversed_on});
    }
  }
  for(const row of accountLedgerRows())if(row.status==="posted")entries.push({
    key:row.id,date:row.date,account:row.account,destination:row.destination??undefined,sequence:row.sequence,
    location:row.location,kind:row.kind,label:row.category,description:row.description,
    amount:row.kind==="expense"?-row.amount:row.amount,
    reference:row.kind==="transfer"?[transferReference(row.id),row.reference].filter(Boolean).join(" · "):[expenseNumbers.get(row.id),row.reference].filter(Boolean).join(" · "),
    party:row.party,notes:row.notes,
  });
  for(const row of accountOpenings())entries.push({key:"opening-"+row.account,kind:"opening",label:"Verified Opening Balance",
    description:row.notes,date:row.date,account:row.account,amount:row.balance,location:""});
  return entries;
}

export function recordedBalance(entries:FinanceEntry[], account:number, through:string) {
  const relevant=entries.filter((row)=>row.date<=through&&row.kind!=="closing"&&(row.account===account||row.destination===account));
  const baseline=relevant.find((row)=>row.kind==="opening");
  return relevant.reduce((balance,row)=>{
    if(row.kind==="opening"||baseline&&row.date<baseline.date)return balance;
    if(row.destination===account)return balance+row.amount;
    return balance+(row.kind==="transfer"?-row.amount:row.amount);
  },baseline?.amount??0);
}

export function financeSales(location:string,from:string,to:string) {
  if(!saleTableExists("workspace_sales"))return {sales:0,outstanding:0};
  const credits=saleTableExists("workspace_replacements")
    ?"coalesce((SELECT sum(r.credit+r.canceled_balance) FROM workspace_replacements r WHERE r.original_sale_id=s.id AND r.occurred_on BETWEEN ? AND ?),0)"
    :"0";
  const canceled=saleTableExists("workspace_replacements")
    ?"coalesce((SELECT sum(r.canceled_balance) FROM workspace_replacements r WHERE r.original_sale_id=s.id),0)"
    :"0";
  const rows=staffDb().prepare(`
    SELECT s.sold_on AS date,s.total+${canceled} AS total,s.outstanding,${credits} AS credits
    FROM workspace_sales s WHERE NOT EXISTS(SELECT 1 FROM workspace_sale_voids v WHERE v.sale_id=s.id)
      AND (?='' OR s.location=?) AND s.sold_on<=?
  `).all(...(credits==="0"?[]:[from,to]),location,location,to) as {date:string;total:number;outstanding:number;credits:number}[];
  return rows.reduce((result,row)=>({
    sales:result.sales+(row.date>=from?row.total:0)-row.credits,
    outstanding:result.outstanding+row.outstanding,
  }),{sales:0,outstanding:0});
}

export function saveFinanceEntry(owner:number,form:FormData) {
  const get=(name:string)=>String(form.get(name)??"").trim();
  const kind=get("kind");
  const id=get("request");
  const date=get("date");
  const raw=get("amount");
  const dateValue=new Date(date+"T00:00:00Z");
  const notes=get("notes");
  if(!validDraftId(id)||!["expense","transfer","closing"].includes(kind)||
    !Number.isFinite(dateValue.valueOf())||dateValue.toISOString().slice(0,10)!==date||date>dateToday()||
    !/^\d{1,8}(?:\.\d{1,2})?$/.test(raw)||!notes||notes.length>500)return false;
  const amount=Math.round(Number(raw)*100);
  const account=salePaymentAccounts().find(({id})=>id===Number(get("account")));
  const destination=kind==="transfer"?salePaymentAccounts().find(({id})=>id===Number(get("destination"))):undefined;
  if(!account||(kind!=="closing"&&amount<=0)||(kind==="closing"&&account.method!=="Cash")||
    (kind==="transfer"&&(!destination||destination.id===account.id)))return false;

  return transact(()=>{
    const db=staffDb();
    db.exec(`CREATE TABLE IF NOT EXISTS workspace_finance_entries (
      id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('expense','transfer','closing')),
      date TEXT NOT NULL, account INTEGER NOT NULL, destination INTEGER, amount INTEGER NOT NULL CHECK(amount>=0),
      expected INTEGER, notes TEXT NOT NULL, owner INTEGER NOT NULL REFERENCES workspace_users(id)
    )`);
    const existing=db.prepare("SELECT owner FROM workspace_finance_entries WHERE id=?").get(id);
    if(existing)return Number(existing.owner)===owner;
    if(kind==="closing"&&db.prepare("SELECT 1 FROM workspace_finance_entries WHERE kind='closing' AND date=? AND account=?").get(date,account.id))return false;
    const balance=kind==="closing"?recordedBalance(financeEntries(),account.id,date):null;
    db.prepare("INSERT INTO workspace_finance_entries VALUES (?,?,?,?,?,?,?,?,?)")
      .run(id,kind,date,account.id,destination?.id??null,amount,balance,notes,owner);
    return true;
  });
}

export function statementPeriod(month:string,year:string,from:string,to:string) {
  const today=dateToday();
  const selectedMonth=/^\d{4}-(0[1-9]|1[0-2])$/.test(month)?month:today.slice(0,7);
  const selectedYear=/^\d{4}$/.test(year)?year:"";
  const first=(selectedYear?selectedYear+"-01":selectedMonth)+"-01";
  const next=new Date(first+"T00:00:00Z");
  next.setUTCMonth(next.getUTCMonth()+(selectedYear?12:1));
  next.setUTCDate(0);
  const valid=(value:string)=>/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(new Date(value+"T00:00:00Z").valueOf())&&new Date(value+"T00:00:00Z").toISOString().slice(0,10)===value;
  const start=valid(from)?from:first;
  const end=valid(to)?to:next.toISOString().slice(0,10);
  return {month:selectedMonth,year:selectedYear,from:start,to:end<start?start:end};
}

export function accountStatement(entries:FinanceEntry[], id:number, from:string,to:string) {
  const scoped=entries.filter((row)=>row.kind!=="closing"&&(row.account===id||row.destination===id));
  const delta=(row:FinanceEntry)=>row.destination===id?row.amount:row.kind==="transfer"?-row.amount:row.amount;
  const previous=scoped.filter((row)=>row.date<from);
  const baseline=scoped.find((row)=>row.kind==="opening"&&row.date<=from);
  const opening=previous.reduce((value,row)=>row.kind!=="opening"&&(!baseline||row.date>=baseline.date)?value+delta(row):value,baseline?.amount??0);
  let balance=opening, incoming=0,outgoing=0;
  const rows=scoped.filter((row)=>row.date>=from&&row.date<=to&&row!==baseline)
    .sort((a,b)=>a.date.localeCompare(b.date)||Number(b.kind==="opening")-Number(a.kind==="opening")||
      (a.sequence??0)-(b.sequence??0)||a.key.localeCompare(b.key,"en",{numeric:true}))
    .map((row,index)=>{
      if(row.kind==="opening") {
        balance=row.amount;
        return {...row,index:index+1,inAmount:0,outAmount:0,balance};
      }
      const movement=delta(row);
      const inAmount=Math.max(0,movement),outAmount=Math.max(0,-movement);
      incoming+=inAmount;outgoing+=outAmount;balance+=movement;
      return {...row,index:index+1,inAmount,outAmount,balance};
    });
  return {opening,incoming,outgoing,balance,rows};
}

export function archivedAccountPayments(account:{name:string;location:string;method:string},from:string,to:string) {
  if(!saleTableExists("workspace_import_rows")||!saleTableExists("workspace_import_batches"))return [];
  const rows=staffDb().prepare(`
    SELECT r.source_row,json_extract(r.normalized,'$."Payment Date"') AS date,
      (SELECT json_extract(s.normalized,'$."Token NO."') FROM workspace_import_rows s
        WHERE s.batch_id=r.batch_id AND s.sheet='INOUT' AND s.kind='history'
          AND json_extract(s.normalized,'$.Reference')=json_extract(r.normalized,'$."Sale Ref"')
          AND json_extract(s.normalized,'$."IN / OUT"')='Sale'
        ORDER BY s.source_row LIMIT 1) AS token,
      json_extract(r.normalized,'$."Actual Amount (INR)"') AS amount,
      json_extract(r.normalized,'$."Payment Ref"') AS reference,
      json_extract(r.normalized,'$.Remarks') AS remarks
    FROM workspace_import_rows r JOIN workspace_import_batches b ON b.id=r.batch_id
    WHERE b.approved_at IS NOT NULL AND r.sheet='Sale Payments'
      AND json_extract(r.normalized,'$."Receiving Account"') = ? COLLATE NOCASE
      AND (? = '' OR json_extract(r.normalized,'$."Selling Location"') = ? COLLATE NOCASE)
      AND json_extract(r.normalized,'$."Payment Date"') BETWEEN ? AND ?
    ORDER BY date DESC,r.source_row
  `).all(account.name,account.method==="Cash"?account.location:"",account.location,from,to);
  return rows as {source_row:number;date:string;token:string|null;amount:string;reference:string;remarks:string}[];
}
