import { canAccessLedger,ledgerDestinationAllowed,ledgerLocations,ownsWorkspace } from "./payment-ledger-access";
import { assignDocumentReference,masterOptions,transactionLocationsFor } from "./workspace-policy.mjs";
import { createHash } from "node:crypto";
import { staffDb, transact } from "./staff-db.mjs";
import { paymentAccountAt, saleLocations, salePaymentAccounts, saleTableExists } from "./workspace-sales.mjs";
import { dateToday } from "./service-workflow";
import { validDraftId } from "./stock-drafts.mjs";

export type LedgerKind="receipt"|"expense"|"transfer";
export type LedgerRow={
  id:string; sequence?:number; kind:LedgerKind; status:"draft"|"posted"|"reversed"; version:number;
  account:number; destination:number|null; date:string; location:string; category:string;
  party:string; description:string; amount:number; reference:string; notes:string; owner?:number; author?:string;
};
export type Reconciliation={id:string;account:number;date:string;recorded:number;actual:number;notes:string;verified:string};
type Actor={id:number;name:string;role:string};

export const ledgerCategories={
  receipt:["Sale receipt","Service payment","Deposit","Capital contribution","Booking advance","Other receipt","Authorized adjustment"],
  expense:["Salary","Rent","Travel","Supplier payment","Service expense","Refund","Withdrawal","Other expense","Authorized adjustment"],
  transfer:["Account transfer"],
} as const;

function initializeLedger() {
  const db=staffDb();
  db.exec(`
    CREATE TABLE IF NOT EXISTS workspace_account_entries (
      id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('receipt','expense','transfer')),
      status TEXT NOT NULL CHECK(status IN ('draft','posted','reversed')), version INTEGER NOT NULL,
      account INTEGER NOT NULL REFERENCES workspace_payment_accounts(id), destination INTEGER REFERENCES workspace_payment_accounts(id),
      date TEXT NOT NULL, location TEXT NOT NULL, category TEXT NOT NULL, party TEXT NOT NULL,
      description TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount>0), reference TEXT NOT NULL,
      notes TEXT NOT NULL, owner INTEGER NOT NULL REFERENCES workspace_users(id)
    );
    CREATE TABLE IF NOT EXISTS workspace_account_entry_audit (
      request TEXT PRIMARY KEY, entry_id TEXT NOT NULL, date INTEGER NOT NULL,
      action TEXT NOT NULL, reason TEXT NOT NULL, previous TEXT NOT NULL, updated TEXT NOT NULL,
      owner INTEGER NOT NULL REFERENCES workspace_users(id)
    );
    CREATE TABLE IF NOT EXISTS workspace_account_reconciliation (
      id TEXT PRIMARY KEY, account INTEGER NOT NULL REFERENCES workspace_payment_accounts(id), date TEXT NOT NULL,
      recorded INTEGER NOT NULL, actual INTEGER NOT NULL, notes TEXT NOT NULL,
      owner INTEGER NOT NULL REFERENCES workspace_users(id)
    );
    CREATE TABLE IF NOT EXISTS workspace_account_categories (
      kind TEXT NOT NULL, name TEXT NOT NULL COLLATE NOCASE, PRIMARY KEY(kind,name)
    );
  `);
}

export function accountLedgerRows():LedgerRow[] {
  const db=staffDb();
  const rows=saleTableExists("workspace_account_entries")
    ? db.prepare("SELECT e.rowid AS sequence,e.*,u.name AS author FROM workspace_account_entries e LEFT JOIN workspace_users u ON u.id=e.owner ORDER BY e.rowid").all() as LedgerRow[] : [];
  if(!saleTableExists("workspace_finance_entries"))return rows;
  const seen=new Set(rows.map(({id})=>id));
  const accounts=new Map(salePaymentAccounts(true).map((account)=>[account.id,account]));
  const legacy=db.prepare(`
    SELECT rowid AS sequence,id,kind,account,destination,date,amount,notes FROM workspace_finance_entries WHERE kind IN ('expense','transfer') ORDER BY rowid
  `).all() as Pick<LedgerRow,"sequence"|"id"|"kind"|"account"|"destination"|"date"|"amount"|"notes">[];
  return [...rows,...legacy.filter(({id})=>!seen.has(id)).map((row):LedgerRow=>({
    ...row,status:"posted",version:0,location:accounts.get(row.account)?.location??"",
    category:row.kind==="transfer"?"Account transfer":"Business expense",party:"",description:row.notes,reference:"",
  }))];
}

export function accountCategories(kind:LedgerKind) {
  const custom=saleTableExists("workspace_account_categories")
    ? (staffDb().prepare("SELECT name FROM workspace_account_categories WHERE kind=? ORDER BY name").all(kind) as {name:string}[]).map(({name})=>name):[];
  return [...new Set([...(kind==="expense"?masterOptions("Expense Categories",[...ledgerCategories.expense]):ledgerCategories[kind]),...custom])];
}

export function ledgerMoney(value:string,signed=false) {
  if(!(signed?/^-?\d{1,8}(?:\.\d{1,2})?$/:/^\d{1,8}(?:\.\d{1,2})?$/).test(value))return undefined;
  return Math.round(Number(value)*100);
}

export function ledgerDate(value:string) {
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
  const date=new Date(value+"T00:00:00Z");
  return Number.isFinite(date.valueOf())&&date.toISOString().slice(0,10)===value;
}

export function transferReference(id:string) {
  return "AT-"+createHash("sha256").update(id).digest("hex").slice(0,12).toUpperCase();
}

function writeRow(row:LedgerRow,owner:number) {
  staffDb().prepare(`
    INSERT INTO workspace_account_entries VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET kind=excluded.kind,status=excluded.status,version=excluded.version,account=excluded.account,
      destination=excluded.destination,date=excluded.date,location=excluded.location,category=excluded.category,party=excluded.party,
      description=excluded.description,amount=excluded.amount,reference=excluded.reference,notes=excluded.notes
  `).run(row.id,row.kind,row.status,row.version,row.account,row.destination,row.date,row.location,row.category,row.party,
    row.description,row.amount,row.reference,row.notes,owner);
}

export function affectAccount(row:Pick<LedgerRow,"account"|"destination">, id:number) {
  return row.account===id||row.destination===id;
}

export function ledgerDelta(row:LedgerRow,id:number) {
  if(row.status!=="posted")return 0;
  if(row.destination===id)return row.amount;
  if(row.account===id)return row.kind==="receipt"?row.amount:-row.amount;
  return 0;
}

export function saveLedgerChange(actor:Actor,account:number,form:FormData):string|undefined {
  const selected=salePaymentAccounts(true).find(({id})=>id===account);
  if(!selected||!canAccessLedger(actor,selected))return "You do not have access to this account.";
  const get=(key:string)=>String(form.get(key)??"").trim();
  const request=get("request"), entry=get("entry"), action=get("intent"), reason=get("reason");
  if(!validDraftId(request)||reason.length>500)return "Check the request and reason.";
  return transact(()=>{
    initializeLedger();
    if(!salePaymentAccounts(true).some((row)=>row.id===account&&canAccessLedger(actor,row)))return "You do not have access to this account.";
    const db=staffDb();
    if(db.prepare("SELECT 1 FROM workspace_account_entry_audit WHERE request=?").get(request))return;
    const old=entry?accountLedgerRows().find((row)=>row.id===entry&&affectAccount(row,account)):undefined;
    if(entry&&!old)return "This entry is no longer available.";
    if(!ownsWorkspace(actor)&&old&&(old.status!=="draft"||old.owner!==actor.id||old.account!==account))
      return "Only your own drafts can be changed from this account.";
    if(old&&old.version!==Number(get("version")))return "The entry changed. Reopen it and review the latest balance.";
    if(old?.status==="reversed"&&action!=="duplicate")return "A reversed entry can only be duplicated as a draft.";
    const correcting=old?.status==="posted"&&action!=="duplicate";
    if(correcting&&!reason)return "Enter a reason for this change.";
    let next:LedgerRow|undefined;
    if(action==="reverse"||action==="move-draft"||action==="delete-draft"||action==="duplicate") {
      if(!old||!ownsWorkspace(actor)&&action!=="delete-draft")return "This action requires owner access.";
      if(action==="delete-draft") {
        if(old.status!=="draft")return "Only drafts can be deleted.";
        if(saleTableExists("workspace_finance_entries")&&db.prepare("SELECT 1 FROM workspace_finance_entries WHERE id=?").get(old.id)) {
          next={...old,status:"reversed",version:old.version+1};
        } else db.prepare("DELETE FROM workspace_account_entries WHERE id=? AND status='draft'").run(old.id);
      } else if(action==="duplicate") {
        next={...old,id:request,version:1,status:"draft",reference:""};
      } else {
        if(old.status!=="posted")return "Choose a posted transaction.";
        next={...old,version:old.version+1,status:action==="reverse"?"reversed":"draft"};
      }
    } else {
      if(action!=="post"&&action!=="save-draft")return "Choose a valid action.";
      if(correcting&&action!=="post")return "Use Move to Draft to withdraw the posted entry.";
      const kind=get("kind") as LedgerKind;
      const date=get("date"), amount=ledgerMoney(get("amount")), description=get("description");
      const party=get("party"), notes=get("notes"), reference=get("reference"), location=get("location");
      const category=get("customCategory")||get("category");
      const accounts=salePaymentAccounts();
      const source=accounts.find(({id})=>id===(old?.account??account));
      const destination=kind==="transfer"?accounts.find(({id})=>id===Number(get("destination"))):undefined;
      if(!source||!canAccessLedger(actor,source)||!ownsWorkspace(actor)&&!ledgerLocations(actor,source).includes(location)||!transactionLocationsFor("sales",saleLocations).includes(location)||!paymentAccountAt(source,location)||!Object.hasOwn(ledgerCategories,kind)||
        !amount||amount<=0||!ledgerDate(date)||date>dateToday()||!description||description.length>160||
        party.length>120||reference.length>120||notes.length>500||!category||category.length>80||
        (kind==="transfer"&&(!destination||!ledgerDestinationAllowed(actor,source,destination))))return "Check the date, account, amount and transaction details.";
      if(!ownsWorkspace(actor)&&get("customCategory"))return "Choose an existing transaction category.";
      if(kind!=="transfer"&&get("customCategory"))db.prepare("INSERT OR IGNORE INTO workspace_account_categories VALUES (?,?)").run(kind,category);
      else if(category!==old?.category&&!accountCategories(kind).includes(category))return "Choose a valid category.";
      next={id:old?.id??request,version:(old?.version??0)+1,kind,status:action==="post"?"posted":"draft",
        account:source.id,destination:destination?.id??null,date,location,category,party,description,amount,reference,notes};
    }
    if(next) {
      writeRow(next,actor.id);
      if(next.kind==="expense"&&next.status==="posted")assignDocumentReference("expense",next.id,"EXP");
    }
    db.prepare("INSERT INTO workspace_account_entry_audit VALUES (?, ?, unixepoch(), ?, ?, ?, ?, ?)")
      .run(request,next?.id??old?.id,action,reason,JSON.stringify(old??null),JSON.stringify(next??null),actor.id);
    return;
  });
}

export function accountAudit(id:string) {
  return saleTableExists("workspace_account_entry_audit")?(staffDb().prepare(`
    SELECT a.request,a.date,a.action,a.reason,u.name AS author FROM workspace_account_entry_audit a
    JOIN workspace_users u ON u.id=a.owner WHERE entry_id=? ORDER BY a.rowid DESC
  `).all(id) as {request:string;date:number;action:string;reason:string;author:string}[]):[];
}

export function reconciliations(account:number):Reconciliation[] {
  return saleTableExists("workspace_account_reconciliation")?staffDb().prepare(`
    SELECT r.*,u.name AS verified FROM workspace_account_reconciliation r JOIN workspace_users u ON u.id=r.owner
    WHERE r.account=? ORDER BY r.date DESC,r.rowid DESC
  `).all(account) as Reconciliation[]:[];
}

export function reconcileAccount(actor:Actor,account:number,form:FormData,balance:(date:string)=>number) {
  const id=String(form.get("request")??""), date=String(form.get("date")??""), notes=String(form.get("notes")??"").trim();
  const actual=ledgerMoney(String(form.get("actual")??""),true);
  if(!salePaymentAccounts(true).some((row)=>row.id===account&&canAccessLedger(actor,row))||
    !validDraftId(id)||!ledgerDate(date)||date>dateToday()||actual===undefined||notes.length>500)return false;
  return transact(()=>{
    if(!salePaymentAccounts(true).some((row)=>row.id===account&&canAccessLedger(actor,row)))return false;
    initializeLedger();
    staffDb().prepare("INSERT INTO workspace_account_reconciliation VALUES (?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING")
      .run(id,account,date,balance(date),actual,notes,actor.id);
    return true;
  });
}
