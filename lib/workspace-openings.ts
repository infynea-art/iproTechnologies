import { createHash } from "node:crypto";
import { staffDb,transact } from "./staff-db.mjs";
import { salePaymentAccounts } from "./workspace-sales.mjs";
import { administrativeAudit,policyTable } from "./workspace-policy.mjs";
import { ledgerDate,ledgerMoney } from "./account-ledger";
import { dateToday } from "./service-workflow";

export type Opening={account:number;date:string;balance:number;notes:string};
type Preview={rows:Opening[];errors:string[]};

function cells(source:string) {
  const result:string[][]=[];
  let row:string[]=[],value="",quoted=false,closed=false;
  for(let index=0;index<source.length;index++) {
    const char=source[index];
    if(quoted) {
      if(char==='"'&&source[index+1]==='"') { value+='"';index++; }
      else if(char==='"') {quoted=false;closed=true;}
      else value+=char;
    } else if(char===","||char==="\n"||char==="\r") {
      row.push(value.trim());value="";closed=false;
      if(char!==",") {
        if(row.some(Boolean))result.push(row);
        row=[];
        if(char==="\r"&&source[index+1]==="\n")index++;
      }
    } else if(char==='"'&&!value&&!closed)quoted=true;
    else if(closed||char==='"')return undefined;
    else value+=char;
  }
  if(quoted)return undefined;
  row.push(value.trim());
  if(row.some(Boolean))result.push(row);
  return result;
}

export function accountOpenings():Opening[] {
  return policyTable("workspace_account_openings")?staffDb().prepare("SELECT account,date,balance,notes FROM workspace_account_openings").all() as Opening[]:[];
}

function parseOpenings(source:string):Preview {
  const parsed=cells(source.replace(/^\uFEFF/,""));
  if(!parsed?.length||parsed.length>501)return {rows:[],errors:["Use a CSV file with up to 500 opening balances."]};
  const [header,...body]=parsed;
  const columns=header.map((value)=>value.toLowerCase());
  const accountColumn=columns.indexOf("account id"),dateColumn=columns.indexOf("opening date"),balanceColumn=columns.indexOf("balance"),notesColumn=columns.indexOf("notes");
  if([accountColumn,dateColumn,balanceColumn].some((index)=>index<0))return {rows:[],errors:["Use the headers Account ID, Opening Date, Balance and optional Notes."]};
  const accounts=new Set(salePaymentAccounts(true).map(({id})=>id));
  const existing=new Set(accountOpenings().map(({account})=>account));
  const seen=new Set<number>();
  const errors:string[]=[],rows:Opening[]=[];
  for(const [index,row] of body.entries()) {
    const account=/^-?\d+$/.test(row[accountColumn]??"")?Number(row[accountColumn]):NaN;
    const date=row[dateColumn]??"",balance=ledgerMoney(row[balanceColumn]??"",true);
    const notes=row[notesColumn]??"";
    let reason="";
    if(!accounts.has(account))reason="Unknown account ID";
    else if(seen.has(account)||existing.has(account))reason="Duplicate account opening balance";
    else if(!ledgerDate(date)||date>dateToday())reason="Enter a verified date in YYYY-MM-DD format";
    else if(balance===undefined)reason="Enter a numeric INR balance";
    else if(notes.length>500)reason="Notes must be at most 500 characters";
    if(reason)errors.push(`Row ${index+2} · ${reason}`);
    else if(balance!==undefined) {seen.add(account);rows.push({account,date,balance,notes});}
  }
  return {rows,errors:body.length?errors:["The CSV has no opening balances."]};
}

export function stageAccountOpenings(owner:number,source:string) {
  const id=createHash("sha256").update(source).digest("hex");
  const preview=parseOpenings(source);
  const db=staffDb();
  db.exec(`CREATE TABLE IF NOT EXISTS workspace_opening_imports (
    id TEXT NOT NULL,owner INTEGER NOT NULL REFERENCES workspace_users(id), preview TEXT NOT NULL,
    applied_at INTEGER, PRIMARY KEY(id,owner)
  )`);
  db.prepare("INSERT OR IGNORE INTO workspace_opening_imports VALUES (?,?,?,NULL)").run(id,owner,JSON.stringify(preview));
  return id;
}

export function openingPreview(owner:number,id:string) {
  if(!/^[a-f0-9]{64}$/.test(id)||!policyTable("workspace_opening_imports"))return undefined;
  const row=staffDb().prepare("SELECT preview,applied_at FROM workspace_opening_imports WHERE id=? AND owner=?").get(id,owner);
  if(!row)return undefined;
  return {...JSON.parse(String(row.preview)) as Preview,applied:Boolean(row.applied_at)};
}

export function confirmAccountOpenings(owner:number,id:string) {
  return transact(()=>{
    const preview=openingPreview(owner,id);
    if(!preview||preview.errors.length||!preview.rows.length)return false;
    if(preview.applied)return true;
    const existing=new Set(accountOpenings().map(({account})=>account));
    if(preview.rows.some((row)=>existing.has(row.account)))return false;
    const db=staffDb();
    db.exec(`CREATE TABLE IF NOT EXISTS workspace_account_openings (
      account INTEGER PRIMARY KEY REFERENCES workspace_payment_accounts(id), date TEXT NOT NULL, balance INTEGER NOT NULL,
      notes TEXT NOT NULL, import_id TEXT NOT NULL, owner INTEGER NOT NULL REFERENCES workspace_users(id)
    )`);
    const insert=db.prepare("INSERT INTO workspace_account_openings VALUES (?,?,?,?,?,?)");
    for(const row of preview.rows)insert.run(row.account,row.date,row.balance,row.notes,id,owner);
    db.prepare("UPDATE workspace_opening_imports SET applied_at=unixepoch() WHERE id=? AND owner=?").run(id,owner);
    administrativeAudit(owner,"Imports","Confirm opening balance import",id,null,preview.rows);
    return true;
  });
}
