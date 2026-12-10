import { randomUUID } from "node:crypto";
import { staffDb,transact } from "../staff-db.mjs";
import { saleTableExists } from "../workspace-sales.mjs";
import { buildReport } from "./report-data";
import { dateToday } from "../service-workflow";
import { dayShift } from "./stock";
import type { ReportQuery,ReportRow } from "./types";

type Snapshot={id:string;month:string;location:string;revision:number;reason:string;actor:string;created:number;rows:string;settings:string};

export function savedReportViews(owner:number) {
  return saleTableExists("workspace_report_views")?staffDb().prepare(
    "SELECT id,name,settings FROM workspace_report_views WHERE owner=? ORDER BY name"
  ).all(owner) as {id:string;name:string;settings:string}[]:[];
}

export function saveReportView(owner:number,name:string,params:ReportQuery) {
  const db=staffDb();
  db.exec(`CREATE TABLE IF NOT EXISTS workspace_report_views (
    id TEXT PRIMARY KEY, owner INTEGER NOT NULL REFERENCES workspace_users(id),
    name TEXT NOT NULL COLLATE NOCASE, settings TEXT NOT NULL, UNIQUE(owner,name)
  )`);
  db.prepare(`INSERT INTO workspace_report_views VALUES (?,?,?,?)
    ON CONFLICT(owner,name) DO UPDATE SET settings=excluded.settings`).run(randomUUID(),owner,name,new URLSearchParams(params).toString());
}

export function stockSnapshots() {
  return saleTableExists("workspace_report_stock_snapshots")?staffDb().prepare(`
    SELECT s.*,u.name AS actor FROM workspace_report_stock_snapshots s JOIN workspace_users u ON u.id=s.owner
    ORDER BY s.month DESC,s.location,s.revision DESC
  `).all() as Snapshot[]:[];
}

export function finalizeStockSnapshot(owner:number,month:string,location:string,reason:string) {
  if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)||month>=dateToday().slice(0,7)||!reason||reason.length>500)return undefined;
  if(location&&!["Warehouse","Bangalore store","Chennai store","Other","In Transit"].includes(location))return undefined;
  const from=month+"-01";
  const date=new Date(from+"T00:00:00Z");
  date.setUTCMonth(date.getUTCMonth()+1);
  const to=dayShift(date.toISOString().slice(0,10),-1);
  const params={categoryId:"inventory",report:"opening",period:"custom",from,to,location};
  return transact(()=>{
    const report=buildReport(params);
    if(!report?.rows.length)return undefined;
    const db=staffDb();
    db.exec(`CREATE TABLE IF NOT EXISTS workspace_report_stock_snapshots (
      id TEXT PRIMARY KEY,month TEXT NOT NULL,location TEXT NOT NULL,revision INTEGER NOT NULL,reason TEXT NOT NULL,
      owner INTEGER NOT NULL REFERENCES workspace_users(id),created INTEGER NOT NULL,rows TEXT NOT NULL,settings TEXT NOT NULL,
      UNIQUE(month,location,revision)
    )`);
    const previous=db.prepare("SELECT revision,rows,id FROM workspace_report_stock_snapshots WHERE month=? AND location=? ORDER BY revision DESC LIMIT 1").get(month,location);
    const serialized=JSON.stringify(report.rows);
    if(previous?.rows===serialized)return String(previous.id);
    const id=randomUUID();
    db.prepare("INSERT INTO workspace_report_stock_snapshots VALUES (?,?,?,?,?,?,unixepoch(),?,?)")
      .run(id,month,location,Number(previous?.revision??0)+1,reason,owner,serialized,JSON.stringify(params));
    return id;
  });
}

export function resolveReport(query:ReportQuery):(NonNullable<ReturnType<typeof buildReport>>&{snapshot?:Snapshot})|undefined {
  if(!query.snapshot)return buildReport(query);
  const snapshot=stockSnapshots().find(({id})=>id===query.snapshot);
  if(!snapshot)return undefined;
  const report=buildReport({...JSON.parse(snapshot.settings) as ReportQuery,columns:query.columns,group:"none"});
  if(!report)return undefined;
  const rows=JSON.parse(snapshot.rows) as ReportRow[];
  const totals=Object.fromEntries(report.columns.filter((column)=>column.total&&rows.every((row)=>typeof row[column.key]==="number"))
    .map(({key})=>[key,rows.reduce((total,row)=>total+Number(row[key]),0)]));
  return {...report,rows,totals,snapshot};
}
