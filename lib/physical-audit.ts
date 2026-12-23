import { requireWorkspaceApproval } from "./administration-approval";
import { staffDb,transact } from "./staff-db.mjs";
import { canUseLocation,hasWorkspacePermission,locationSettings,policyTable } from "./workspace-policy.mjs";
import { serviceStockNotes } from "./workspace-service";
import { dateToday } from "./service-workflow";
import { editableDetails,editInventory,inventoryUnits,inventoryStatuses,isService,tokenValues,type Fields,type Unit } from "./workspace-inventory";

type Actor={id:number;name:string;role:string;roleId:string;locationId:string};
type Audit={id:number;date:string;location:string;author:string;created_at:number;closed_at:number|null};
export type CheckStatus=""|"Yes"|"No";
export type AuditLaptop={token:string;serial:string;model:string;brand:string;series:string;processor:string;ram:string;ssd:string;graphics:string;condition:string;inventoryStatus:string;ramUpgradable?:string;touch?:string;issues?:string[]};
type Check={token:string;status:CheckStatus;remarks:string;version:number;snapshot:string;observed:string;reviewer_name:string|null;checked_at:number|null};
type Change={id:number;token:string;reason:string;previous:string;updated:string;actor:string;changed_at:number};

export const auditNumber=(id:number)=>"AUD-"+String(id).padStart(4,"0");
export const auditPath="/admin/audit";
export const auditUrl=(id:number)=>auditPath+"?id="+id;
const auditTable="workspace_physical_audits";

export function auditSites(actor:Actor) {
  return locationSettings().filter((site)=>site.active&&canUseLocation(actor,site.stockName)).map(({stockName})=>stockName);
}

export function auditPermissions(actor:Actor) {
  const permitted=(action:string)=>hasWorkspacePermission(actor,"Audit",action);
  return {view:permitted("View"),create:permitted("Create"),edit:permitted("Edit"),confirm:permitted("Confirm"),export:permitted("Export"),
    correct:permitted("Edit")&&hasWorkspacePermission(actor,"Inventory","Edit")};
}

export function auditSnapshot(unit:Unit):AuditLaptop {
  return {token:unit.token,serial:unit.serial,model:unit.model,brand:unit.brand,series:unit.series,processor:unit.processor,
    ram:unit.fields.RAM||"",ssd:unit.fields.SSD||"",
    ramUpgradable:unit.fields["RAM Upgrade Option"]||unit.fields["RAM Upgrade"]||"",
    touch:unit.fields["Touch / NOn Touch"]||unit.fields["Touch / Non Touch"]||unit.fields.Touch||"",graphics:unit.fields.Graphics||"",condition:unit.condition,inventoryStatus:unit.status||""};
}

function initialize() {
  staffDb().exec(`
    CREATE TABLE IF NOT EXISTS workspace_physical_audits (
      id INTEGER PRIMARY KEY, date TEXT NOT NULL, location TEXT NOT NULL,
      owner INTEGER NOT NULL REFERENCES workspace_users(id), created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      closed_at INTEGER, closed_by INTEGER REFERENCES workspace_users(id), UNIQUE(date,location)
    );
    CREATE TABLE IF NOT EXISTS workspace_physical_audit_checks (
      audit_id INTEGER NOT NULL REFERENCES workspace_physical_audits(id),token TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT '' CHECK(status IN ('','Yes','No')),remarks TEXT NOT NULL DEFAULT '',
      snapshot TEXT NOT NULL,observed TEXT NOT NULL,version INTEGER NOT NULL DEFAULT 1,
      reviewer INTEGER REFERENCES workspace_users(id),checked_at INTEGER,PRIMARY KEY(audit_id,token)
    );
  `);
}

const runsQuery=`SELECT a.*,u.name AS author FROM workspace_physical_audits a JOIN workspace_users u ON u.id=a.owner`;
const checkQuery=`SELECT c.*,u.name AS reviewer_name FROM workspace_physical_audit_checks c LEFT JOIN workspace_users u ON u.id=c.reviewer`;
const readAudit=(id:number)=>staffDb().prepare(runsQuery+" WHERE a.id=?").get(id) as Audit|undefined;
const faultySnapshot=(laptop:AuditLaptop)=>[laptop.condition,laptop.inventoryStatus].some(value=>/^faulty$/i.test(value));
const eligibleUnit=(unit:Unit,location:string)=>unit.site===location&&
  !["Sold","In Transit","Receipt voided"].includes(unit.status??"")&&!inventoryStatuses.faulty[1](unit);
const issuesFor=(units:Unit[])=>serviceStockNotes(units.map(unit=>isService(unit)?unit:{...unit,remarks:""}));
const issuesList=(notes:string|undefined)=>notes?.split(" · ").filter(Boolean)??[];
const canView=(actor:Actor,audit:Audit|undefined):audit is Audit=>Boolean(audit&&auditPermissions(actor).view&&canUseLocation(actor,audit.location));

export function auditHistory(actor:Actor) {
  if(!auditPermissions(actor).view||!policyTable(auditTable))return [];
  return (staffDb().prepare(runsQuery+" ORDER BY a.date DESC,a.id DESC").all() as Audit[]).filter((audit)=>canView(actor,audit));
}

export function readPhysicalAudit(actor:Actor,id:number) {
  if(!policyTable(auditTable))return;
  const audit=readAudit(id);
  if(!canView(actor,audit))return;
  const db=staffDb();
  const saved=(db.prepare(checkQuery+" WHERE audit_id=? ORDER BY token COLLATE NOCASE").all(id) as Check[]).map((row)=>({
    ...row,original:JSON.parse(row.snapshot) as AuditLaptop,laptop:JSON.parse(row.observed) as AuditLaptop,
  }));
  const tokens=new Set(saved.map(row=>row.token));
  const live=audit.closed_at?[]:inventoryUnits().filter(unit=>tokens.has(unit.token));
  const current=new Map(live.map(unit=>[unit.token,unit]));
  const issues=issuesFor(live.filter(unit=>eligibleUnit(unit,audit.location)));
  const checks=saved.flatMap<(typeof saved)[number]&{unit?:Unit;issues:string[]}>(row=>{
    const unit=current.get(row.token);
    if(faultySnapshot(row.original)||faultySnapshot(row.laptop)||unit&&inventoryStatuses.faulty[1](unit))return [];
    if(!unit||!eligibleUnit(unit,audit.location))return [{...row,unit:undefined,issues:row.laptop.issues??[]}];
    const currentIssues=issuesList(issues.get(row.token));
    return [{...row,unit,issues:currentIssues,laptop:{...auditSnapshot(unit),issues:currentIssues}}];
  });
  const changes=db.prepare("SELECT 1 FROM pragma_table_info('workspace_inventory_audit') WHERE name='physical_audit_id'").get()
    ? (db.prepare(`SELECT a.id,a.token,a.reason,a.previous,a.updated,u.name AS actor,a.changed_at
      FROM workspace_inventory_audit a JOIN workspace_users u ON u.id=a.actor WHERE physical_audit_id=? ORDER BY a.id`).all(id) as Change[])
      .map((change)=>({...change,before:JSON.parse(change.previous) as Fields,after:JSON.parse(change.updated) as Fields}))
    : [];
  const included=new Set(checks.map(row=>row.token));
  return {audit,checks,changes:changes.filter(change=>included.has(change.token))};
}

export function startPhysicalAudit(actor:Actor,date:string,location:string):{id:number}|{error:string} {
  const access=auditPermissions(actor);
  if(!access.view||!access.create||!auditSites(actor).includes(location))return {error:"Choose an audit location you can access."};
  const day=new Date(date+"T00:00:00Z");
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(+day)||day.toISOString().slice(0,10)!==date||date>dateToday()) {
    return {error:"Choose a valid audit date up to today."};
  }
  return transact(()=>{
    initialize();
    const db=staffDb();
    const previous=db.prepare("SELECT id FROM workspace_physical_audits WHERE date=? AND location=?").get(date,location);
    if(previous)return {id:Number(previous.id)};
    const units=inventoryUnits().filter(unit=>eligibleUnit(unit,location));
    const issues=issuesFor(units);
    if(!units.length)return {error:"No laptop tokens are currently recorded at this location."};
    const id=Number(db.prepare("INSERT INTO workspace_physical_audits(date,location,owner) VALUES(?,?,?)").run(date,location,actor.id).lastInsertRowid);
    const add=db.prepare("INSERT INTO workspace_physical_audit_checks(audit_id,token,snapshot,observed) VALUES(?,?,?,?)");
    for(const unit of units) {
      const snapshot=JSON.stringify({...auditSnapshot(unit),issues:issuesList(issues.get(unit.token))});
      add.run(id,unit.token,snapshot,snapshot);
    }
    return {id};
  });
}

export function savePhysicalCheck(actor:Actor,id:number,token:string,form:FormData) {
  if(!auditPermissions(actor).edit||!policyTable(auditTable))return "Audit edit access is required.";
  const status=String(form.get("status")??"");
  const remarks=String(form.get("remarks")??"").trim();
  const correction=form.get("correction")==="yes";
  if(!["Yes","No",""].includes(status)||remarks.length>500)return "Pick Yes or No and enter up to 500 characters of remarks.";
  if(correction&&(status!=="Yes"||!remarks||!auditPermissions(actor).correct))return "Mark the laptop Yes and add remarks explaining the correction.";
  if(correction) {
    const preview=readAudit(id);
    if(!canView(actor,preview)||preview.closed_at)return "This audit is closed or unavailable.";
    const revision=staffDb().prepare("SELECT version FROM workspace_physical_audit_checks WHERE audit_id=? AND token=?").get(id,token)?.version;
    if(revision!==Number(form.get("revision")))return "This row changed. Reopen the audit and review the latest entry.";
    const approval=requireWorkspaceApproval(actor,"Stock Adjustments",0,form,`${auditNumber(id)} · ${token}`,remarks);
    if(approval)return approval;
  }
  return transact(()=>{
    const audit=readAudit(id);
    if(!canView(actor,audit)||audit.closed_at)return "This audit is closed or unavailable.";
    const db=staffDb();
    const existing=db.prepare("SELECT version,observed FROM workspace_physical_audit_checks WHERE audit_id=? AND token=?").get(id,token);
    if(!existing||existing.version!==Number(form.get("revision")))return "This row changed. Reopen the audit and review the latest entry.";
    const unit=inventoryUnits().find(item=>item.token===token);
    const saved=JSON.parse(String(existing.observed)) as AuditLaptop;
    if(faultySnapshot(saved)||unit&&inventoryStatuses.faulty[1](unit))return "Faulty stock is excluded from physical audits.";
    let observed=String(existing.observed);
    if(correction) {
      const update=new FormData();
      update.set("token",token);
      update.set("version",String(form.get("inventoryVersion")??""));
      update.set("mode","details");
      update.set("reason",remarks);
      for(const field of editableDetails) {
        if(field==="Remarks")continue;
        const value=form.get(field);
        if(typeof value==="string")update.set(field,value);
      }
      const condition=form.get("Condition");
      if(typeof condition==="string")update.set("Condition",condition);
      const error=editInventory(actor,update,audit);
      if(error)return error;
      const corrected=inventoryUnits().find((item)=>item.token===token);
      if(corrected)observed=JSON.stringify(auditSnapshot(corrected));
    }
    db.prepare(`UPDATE workspace_physical_audit_checks SET status=?,remarks=?,observed=?,reviewer=?,checked_at=unixepoch(),version=version+1
      WHERE audit_id=? AND token=?`).run(status,remarks,observed,actor.id,id,token);
    return "";
  });
}

export function completePhysicalAudit(actor:Actor,id:number) {
  if(!auditPermissions(actor).confirm||!policyTable(auditTable))return "Audit confirmation access is required.";
  return transact(()=>{
    const audit=readAudit(id);
    if(!canView(actor,audit))return "This audit is unavailable.";
    if(audit.closed_at)return "";
    const db=staffDb();
    const report=readPhysicalAudit(actor,id)!;
    if(report.checks.some(row=>!row.status))
      return "Save a Yes or No result for every laptop before completing the audit.";
    const freeze=db.prepare("UPDATE workspace_physical_audit_checks SET observed=? WHERE audit_id=? AND token=?");
    for(const row of report.checks)freeze.run(JSON.stringify(row.laptop),id,row.token);
    const included=new Set(report.checks.map(row=>row.token));
    for(const row of db.prepare("SELECT token,observed FROM workspace_physical_audit_checks WHERE audit_id=?").all(id)){
      if(!included.has(String(row.token)))freeze.run(JSON.stringify({...JSON.parse(String(row.observed)),inventoryStatus:"Faulty"}),id,row.token);
    }
    db.prepare("UPDATE workspace_physical_audits SET closed_at=unixepoch(),closed_by=? WHERE id=?").run(actor.id,id);
    return "";
  });
}

export function auditCorrectionFields(unit:Unit) {
  const values=tokenValues(unit);
  return {...Object.fromEntries(editableDetails.filter((key)=>key!=="Remarks").map((key)=>[key,
    values[key]||({Brand:unit.brand,Model:unit.model,Series:unit.series} as Fields)[key]||""])),Condition:unit.condition};
}

export function auditCounts(checks:readonly {status:CheckStatus}[]) {
  const yes=checks.filter((row)=>row.status==="Yes").length;
  const no=checks.filter((row)=>row.status==="No").length;
  return {yes,no,pending:checks.length-yes-no,total:checks.length};
}
