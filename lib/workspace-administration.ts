import { randomUUID } from "node:crypto";
import { chmodSync,mkdirSync,statSync } from "node:fs";
import { dirname,resolve } from "node:path";
import { hashPassword,openReadOnlyDb,staffDb,transact } from "./staff-db.mjs";
import { workspaceLocations } from "./admin-workspace.mjs";
import { administrativeAudit,adminSettings,approvalKinds,employeeLocations,hasWorkspacePermission,initializePolicy,
  locationCapabilities,locationSettings,masterGroups,masterRows,permissionActions,permissionKey,permissionModules,
  policyTable,rolePolicy,sensitivePermissions } from "./workspace-policy.mjs";

export type Administrator={id:number;role:string;roleId?:string};
const ownerRole="Owner / Super Admin";
const text=(form:FormData,key:string)=>String(form.get(key)??"").trim();
const uuid=/^[0-9a-f-]{36}$/;
const emailPattern=/^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const telephone=/^[+\d ()-]{7,25}$/;

type Employee={id:number;name:string;email:string;mobile:string;role_id:string;role:string;location_id:string;enabled:number;last_login:number|null};
type Role={id:string;name:string};

export function employees() {
  workspaceLocations();
  return (staffDb().prepare(`
    SELECT u.id,u.name,u.email,u.mobile,u.role_id,r.name AS role,u.location_id,u.enabled,u.last_login
    FROM workspace_users u JOIN workspace_roles r ON r.id=u.role_id ORDER BY u.name,u.id
  `).all() as Employee[]).map((employee)=>({...employee,locations:employeeLocations(employee.id)}));
}

export function roles() {
  workspaceLocations();
  return staffDb().prepare("SELECT id,name FROM workspace_roles ORDER BY id='owner' DESC,name").all() as Role[];
}

function protectedRole(id:string) {
  return ["owner","administrator"].includes(id)||Boolean(rolePolicy(id)?.some((permission:string)=>permission.startsWith("Administration:")));
}

export function canManageEmployee(actor:Administrator,role:string) {
  return role!=="owner"&&(actor.role===ownerRole||hasWorkspacePermission(actor,"Administration","Edit")&&!protectedRole(role));
}

export async function saveEmployee(actor:Administrator,form:FormData) {
  const id=Number(form.get("id")??0),reset=text(form,"operation")==="password";
  if(!hasWorkspacePermission(actor,"Administration",id?"Edit":"Create")||!Number.isSafeInteger(id)||id<0)return false;
  const name=text(form,"name"),email=text(form,"email").toLowerCase(),mobile=text(form,"mobile"),role=text(form,"role"),location=text(form,"location");
  const assigned=[...new Set([location,...form.getAll("assigned").map(String)])];
  const password=String(form.get("password")??"");
  if((reset||!id)&&(password.length<12||password.length>128))return false;
  if(!reset&&(!name||name.length>100||!emailPattern.test(email)||email.length>254||(mobile&&!telephone.test(mobile))))return false;
  const hashed=reset||!id?await hashPassword(password):"";
  return transact(()=>{
    const db=initializePolicy();
    const previous=id?employees().find((row)=>row.id===id):undefined;
    if(id&&(!previous||!canManageEmployee(actor,previous.role_id)))return false;
    if(reset) {
      if(!previous)return false;
      db.prepare("UPDATE workspace_users SET password=? WHERE id=?").run(hashed,id);
      db.prepare("DELETE FROM workspace_sessions WHERE user_id=?").run(id);
      administrativeAudit(actor.id,"Employees","Reset password",String(id),null,{sessionsRevoked:true});
      return true;
    }
    const locations=locationSettings();
    if(!roles().some((row)=>row.id===role)||!canManageEmployee(actor,role)||
      !assigned.every((key)=>locations.some((site)=>site.id===key&&site.active))||
      db.prepare("SELECT 1 FROM workspace_users WHERE email=? AND id<>?").get(email,id))return false;
    const saved=id||Number(db.prepare(`
      INSERT INTO workspace_users (name,email,mobile,password,role_id,location_id,created_at) VALUES (?,?,?,?,?,?,unixepoch())
    `).run(name,email,mobile,hashed,role,location).lastInsertRowid);
    if(id)db.prepare("UPDATE workspace_users SET name=?,email=?,mobile=?,role_id=?,location_id=? WHERE id=?").run(name,email,mobile,role,location,id);
    db.prepare("DELETE FROM workspace_employee_locations WHERE user_id=?").run(saved);
    const assign=db.prepare("INSERT INTO workspace_employee_locations VALUES (?,?)");
    for(const site of assigned)assign.run(saved,site);
    if(previous&&(previous.role_id!==role||previous.location_id!==location||previous.email!==email||
      previous.locations.some((site)=>!assigned.includes(site))))db.prepare("DELETE FROM workspace_sessions WHERE user_id=?").run(saved);
    administrativeAudit(actor.id,"Employees",id?"Edit employee":"Add employee",String(saved),previous,{name,email,mobile,role,location,assigned});
    return true;
  });
}

export function changeEmployeeStatus(actor:Administrator,id:number,operation:string,reason:string) {
  if(!hasWorkspacePermission(actor,"Administration","Edit")||!reason||reason.length>500||
    !["activate","deactivate","sessions"].includes(operation)||id===actor.id)return false;
  return transact(()=>{
    const employee=employees().find((row)=>row.id===id);
    if(!employee||!canManageEmployee(actor,employee.role_id))return false;
    const db=initializePolicy();
    if(operation!=="sessions")db.prepare("UPDATE workspace_users SET enabled=? WHERE id=?").run(operation==="activate"?1:0,id);
    if(operation!=="activate")db.prepare("DELETE FROM workspace_sessions WHERE user_id=?").run(id);
    administrativeAudit(actor.id,"Employees",({activate:"Activate employee",deactivate:"Deactivate employee",sessions:"Revoke all sessions"})[operation as "activate"],String(id),
      {enabled:employee.enabled},{enabled:operation==="sessions"?employee.enabled:Number(operation==="activate")},reason);
    return true;
  });
}

export const permissionCatalog=[
  ...permissionModules.flatMap((module)=>permissionActions.map((action)=>permissionKey(module,action))),
  ...sensitivePermissions.map((permission)=>permissionKey("Sensitive",permission)),
];

export function saveRole(actor:Administrator,form:FormData) {
  const id=text(form,"id"),name=text(form,"name");
  const permissions=[...new Set(form.getAll("permission").map(String))];
  if(actor.role!==ownerRole||id==="owner"||!name||name.length>80||permissions.some((value)=>!permissionCatalog.includes(value)))return false;
  return transact(()=>{
    const db=initializePolicy();
    const existing=roles();
    const previous=id?existing.find((role)=>role.id===id):undefined;
    if(id&&!previous||existing.some((role)=>role.name.toLowerCase()===name.toLowerCase()&&role.id!==id))return false;
    const key=id||randomUUID();
    const before=rolePolicy(key);
    if(previous&&["administrator","inventory","warehouse","service","blr","chennai","accounts","purchase","storefront","store-manager","sales"].includes(key)&&name!==previous.name)return false;
    if(!id)db.prepare("INSERT INTO workspace_roles VALUES (?,?)").run(key,name);
    else db.prepare("UPDATE workspace_roles SET name=? WHERE id=?").run(name,key);
    db.prepare("INSERT INTO workspace_role_policies VALUES (?,?) ON CONFLICT(role_id) DO UPDATE SET permissions=excluded.permissions").run(key,JSON.stringify(permissions));
    administrativeAudit(actor.id,"Permissions","Save role",key,{name:previous?.name,permissions:before},{name,permissions});
    return true;
  });
}

export function saveLocation(actor:Administrator,form:FormData) {
  const id=text(form,"id"),name=text(form,"name"),type=text(form,"type"),address=text(form,"address"),phone=text(form,"phone");
  const employee=text(form,"employee"),capabilities=[...new Set(form.getAll("capability").map(String))],active=form.get("active")==="on";
  if(actor.role!==ownerRole||!name||name.length>100||!["Warehouse","Store","External Service","Collection Point","Other"].includes(type)||
    address.length>500||phone&&!telephone.test(phone)||capabilities.some((key)=>!locationCapabilities.includes(key)))return false;
  return transact(()=>{
    const db=initializePolicy();
    const all=locationSettings();
    const previous=id?all.find((item)=>item.id===id):undefined;
    if(id&&!previous||all.some((item)=>item.id!==id&&[item.name,item.stockName].some((value)=>value.toLowerCase()===name.toLowerCase())))return false;
    if(employee&&!employees().some((row)=>String(row.id)===employee))return false;
    const key=id||randomUUID();
    if(!id)db.prepare("INSERT INTO workspace_locations VALUES (?,?)").run(key,name);
    else db.prepare("UPDATE workspace_locations SET name=? WHERE id=?").run(name,key);
    const stockName=previous?.stockName??name;
    const details={type,address,phone,employee,capabilities};
    db.prepare(`INSERT INTO workspace_location_settings VALUES (?,?,?,?)
      ON CONFLICT(location_id) DO UPDATE SET status=excluded.status,details=excluded.details`)
      .run(key,stockName,Number(active),JSON.stringify(details));
    administrativeAudit(actor.id,"Locations","Save location",key,previous,{name,stockName,active,details});
    return true;
  });
}

export function saveMasterValue(actor:Administrator,form:FormData) {
  const group=text(form,"group"),original=text(form,"original"),value=text(form,"value"),position=Number(text(form,"position"));
  const active=form.get("active")==="on";
  if(actor.role!==ownerRole||!masterGroups.includes(group)||!value||value.length>140||!Number.isInteger(position)||position<0||position>100000)return false;
  return transact(()=>{
    const db=initializePolicy();
    const options=masterRows(group);
    const previous=original?options.find((row)=>row.original===original):undefined;
    if(original&&!previous||options.some((row)=>row.original!==original&&(String(row.value).toLowerCase()===value.toLowerCase()||String(row.original).toLowerCase()===value.toLowerCase())))return false;
    db.prepare(`INSERT INTO workspace_master_values VALUES (?,?,?,?,?)
      ON CONFLICT(group_name,original) DO UPDATE SET value=excluded.value,position=excluded.position,active=excluded.active`)
      .run(group,original||value,value,position,Number(active));
    administrativeAudit(actor.id,"Master Data","Save value",group,previous,{value,position,active});
    return true;
  });
}

export const settingsFields={
  business:[
    ["name","Business Name",120],["logo","Company Logo URL",500],["address","Business Address",500],
    ["phone","Contact Number",30],["email","Email Address",254],["website","Website URL",500],
    ["signature","Authorized Signature Label",100],["registration","Business Registration",150],
  ],
  policies:[
    ["replacementMonths","Replacement Warranty (months)",3],["supportMonths","Service Support (months)",3],
    ["coverage","Warranty Coverage",3000],["returnEligibility","Return Eligibility",3000],["replacementEligibility","Replacement Eligibility",3000],
    ["refundRules","Refund Approval Rules",3000],["repairWarranty","Repair Warranty",3000],["bookingPolicy","Booking Cancellation Policy",3000],
  ],
  numbering:[
    ["stockIn","Stock IN Prefix",12],["sales","Sales Prefix",12],["stockMove","Stock Move Prefix",12],
    ["serviceStockMove","Service Stock Move Prefix",12],["serviceMove","Service Move Others Prefix",12],["service","Service Job Prefix",12],
    ["customer","Customer Prefix",12],["product","Product Prefix",12],["replacement","Replacement Prefix",12],
    ["refund","Refund Prefix",12],["payment","Payment Prefix",12],["expense","Expense Prefix",12],["purchase","Purchase Prefix",12],
  ],
} as const;
export const settingsDefaults:Record<keyof typeof settingsFields,Record<string,string>>={
  business:{},
  policies:{replacementMonths:"3",supportMonths:"12"},
  numbering:{stockIn:"IN",sales:"SALE",stockMove:"Mov",serviceStockMove:"SMove",serviceMove:"SMoveO",service:"SVC",customer:"CUST",product:"PRD",
    replacement:"RET",refund:"REF",payment:"PAY",expense:"EXP",purchase:"PUR"},
};

export function saveSettings(actor:Administrator,section:keyof typeof settingsFields,form:FormData) {
  if(actor.role!==ownerRole||!Object.hasOwn(settingsFields,section))return false;
  const values=Object.fromEntries(settingsFields[section].map(([key])=>[key,text(form,key)]));
  if(settingsFields[section].some(([key,,limit])=>values[key].length>limit))return false;
  if(section==="business"&&(!values.name||values.email&&!emailPattern.test(values.email)||
    [values.website,values.logo].some((url)=>url&&!/^https:\/\/[^\s]+$/.test(url))))return false;
  if(section==="policies"&&(!/^\d{1,3}$/.test(values.replacementMonths)||!/^\d{1,3}$/.test(values.supportMonths)))return false;
  if(section==="numbering"&&(Object.values(values).some((value)=>!/^[A-Za-z][A-Za-z0-9]{0,11}$/.test(value))||
    new Set(Object.values(values).map((value)=>value.toLowerCase())).size!==Object.keys(values).length))return false;
  return transact(()=>{
    const db=initializePolicy();
    const previous=adminSettings(section,settingsDefaults[section]);
    db.prepare("INSERT INTO workspace_admin_settings VALUES (?,?) ON CONFLICT(section) DO UPDATE SET details=excluded.details").run(section,JSON.stringify(values));
    if(section==="business")db.prepare("UPDATE workspace_business SET name=? WHERE id=1").run(values.name);
    administrativeAudit(actor.id,"Business Settings","Save configuration",section,previous,values);
    return true;
  });
}

export type QCCheck={id:string;device:string;label:string;position:number;required:boolean;active:boolean};

export function qcChecks():QCCheck[] {
  return adminSettings("qc",{items:[]}).items;
}

export function saveQCCheck(actor:Administrator,form:FormData) {
  const id=text(form,"id"),device=text(form,"device"),label=text(form,"label"),position=Number(text(form,"position"));
  if(actor.role!==ownerRole||!["Laptop","Monitor","CPU"].includes(device)||!label||label.length>140||!Number.isInteger(position)||position<0||position>100000)return false;
  return transact(()=>{
    const items=qcChecks();
    const old=items.find((item)=>item.id===id);
    if(id&&!old||items.some((item)=>item.id!==id&&item.device===device&&item.label.toLowerCase()===label.toLowerCase()))return false;
    const next={id:id||randomUUID(),device,label,position,required:form.get("required")==="on",active:form.get("active")==="on"};
    initializePolicy().prepare("INSERT INTO workspace_admin_settings VALUES ('qc',?) ON CONFLICT(section) DO UPDATE SET details=excluded.details")
      .run(JSON.stringify({items:[...items.filter((item)=>item.id!==id),next]}));
    administrativeAudit(actor.id,"Service & QC","Save checklist item",next.id,old,next);return true;
  });
}

export function approvalRules() {
  return policyTable("workspace_approval_rules")?staffDb().prepare("SELECT * FROM workspace_approval_rules ORDER BY kind,role_id").all() as
    {kind:string;role_id:string;enabled:number;threshold:number}[]:[];
}

export function saveApprovalRule(actor:Administrator,form:FormData) {
  const kind=text(form,"kind"),role=text(form,"role"),raw=text(form,"threshold");
  const enabled=form.get("enabled")==="on";
  if(actor.role!==ownerRole||!approvalKinds.includes(kind)||(role!=="*"&&!roles().some(({id})=>id===role))||!/^(?:\d{1,8})(?:\.\d{1,2})?$/.test(raw))return false;
  return transact(()=>{
    const db=initializePolicy();
    const before=approvalRules().find((item)=>item.kind===kind&&item.role_id===role);
    const threshold=Math.round(Number(raw)*100);
    db.prepare("INSERT INTO workspace_approval_rules VALUES (?,?,?,?) ON CONFLICT(kind,role_id) DO UPDATE SET enabled=excluded.enabled,threshold=excluded.threshold")
      .run(kind,role,Number(enabled),threshold);
    administrativeAudit(actor.id,"Approvals","Save rule",kind,before,{role,enabled,threshold});
    return true;
  });
}

export function approvalRequests() {
  return policyTable("workspace_approval_requests")?staffDb().prepare(`
    SELECT r.id,r.kind,r.reference,r.reason,r.impact,r.status,r.created_at,r.decision,u.name AS employee
    FROM workspace_approval_requests r JOIN workspace_users u ON u.id=r.actor ORDER BY r.id DESC
  `).all() as {id:number;kind:string;reference:string;reason:string;impact:number;status:string;created_at:number;decision:string|null;employee:string}[]:[];
}

export function decideApproval(actor:Administrator,form:FormData) {
  const id=Number(form.get("id")),status=text(form,"decision"),reason=text(form,"reason");
  if(actor.role!==ownerRole||!Number.isSafeInteger(id)||!["approved","rejected"].includes(status)||!reason||reason.length>500)return false;
  return transact(()=>{
    const db=initializePolicy();
    const result=db.prepare("UPDATE workspace_approval_requests SET status=?,decision=?,decided_at=unixepoch(),decided_by=? WHERE id=? AND status='pending'").run(status,reason,actor.id,id);
    if(!result.changes)return false;
    administrativeAudit(actor.id,"Approvals",status,String(id),{status:"pending"},{status},reason);
    return true;
  });
}

type Backup={id:string;created_at:number;size:number;employee:string};
const backupFolder=()=>resolve(dirname(resolve(/* turbopackIgnore: true */ process.env.IPRO_INVENTORY_DB||".data/inventory.sqlite")),"workspace-backups");
const backupPath=(id:string)=>resolve(/* turbopackIgnore: true */ backupFolder(),id+".sqlite");

export function backups():Backup[] {
  return policyTable("workspace_backup_history")?staffDb().prepare(`
    SELECT b.id,b.created_at,b.size,u.name AS employee FROM workspace_backup_history b
    JOIN workspace_users u ON u.id=b.owner ORDER BY b.created_at DESC
  `).all() as Backup[]:[];
}

export function createBackup(actor:Administrator) {
  if(actor.role!==ownerRole)return false;
  const id=randomUUID(),path=backupPath(id);
  mkdirSync(backupFolder(),{recursive:true,mode:0o700});
  const db=staffDb();
  db.prepare("VACUUM INTO ?").run(path);
  chmodSync(path,0o600);
  const copy=openReadOnlyDb(path);
  try {
    if(copy.prepare("PRAGMA quick_check").get()?.quick_check!=="ok")return false;
  } finally {copy.close();}
  const size=statSync(path).size;
  return transact(()=>{
    db.exec("CREATE TABLE IF NOT EXISTS workspace_backup_history (id TEXT PRIMARY KEY,created_at INTEGER NOT NULL,size INTEGER NOT NULL,owner INTEGER NOT NULL REFERENCES workspace_users(id))");
    db.prepare("INSERT INTO workspace_backup_history VALUES (?,unixepoch(),?,?)").run(id,size,actor.id);
    administrativeAudit(actor.id,"Security","Create database backup",id,null,{size});
    return true;
  });
}

export function authorizedBackupPath(id:string) {
  return uuid.test(id)&&backups().some((row)=>row.id===id)?backupPath(id):undefined;
}
