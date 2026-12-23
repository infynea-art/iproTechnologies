import { customerReferenceLabel } from "./customer-reference.mjs";
import { createHash } from "node:crypto";
import { staffDb, transact } from "./staff-db.mjs";

export const permissionModules=[
  "Administration","Inventory","Stock Operations","Sales","Service & QC","Components","Finance","Returns & Replacements","Purchase","Customers","Reports","Audit","Storefront","Prices",
];
export const permissionActions=["View","Create","Edit","Confirm","Approve","Delete Draft","Reverse","Export"];
export const sensitivePermissions=[
  "Internal Final Price","Circle Pricing","Customer Information","Bargaining Category","Finance & Account Balances",
  "Payment Corrections","Discounts","Refund Approvals","Historical Transaction Corrections",
];
export const masterGroups=[
  "Categories","Brands","Series","Models","Storefront Specification Names","Product Configurations","Processor Brands","Processor Generations","Processor Variants",
  "RAM Capacity","RAM Type","RAM Upgrade Options","SSD Capacity","SSD Type","Screen Size","Resolution","Touch","Keyboard Backlight",
  "Graphics","Product Conditions","Customer References","Bargaining Categories","Expense Categories","Payment Methods","Transfer Purposes",
  "Transport Methods","Return Reasons","Replacement Reasons","Correction Reasons","Service Issue Categories","Technicians",
  "External Service Providers","Service Types","Spare Part Categories","Service Charges",
];
export const approvalKinds=[
  "Sales Below Approved Price","Customer Credit Sales","Discounts","Refunds","Warranty Replacements","Stock Adjustments",
  "Component Disposal","Payment Corrections","Move to Draft","Transaction Reversals",
];

const defaultMaster={
  "Storefront Specification Names":["Series","Category","Processor brand","Processor","RAM","RAM upgrade option","RAM upgrade","SSD","SSD upgrade",
    "Model / product","Screen size","Resolution","Touch / non touch","Graphics","Keyboard backlight","Wi-Fi","Ports","Panel type","Refresh rate",
    "Type-C","Power delivery","Colour","Brightness","Stand type","Length","Width","Warranty","Compatibility","Battery","Display","Keyboard"],
  "Customer References":["Google","Google Maps","Instagram","Facebook","WhatsApp","YouTube","OLX","Website","Walk-In","Friend Referral","Existing Customer","Corporate","Other"],
  "Bargaining Categories":["Neutral","Green","Green+","Red","Red++"],
  "Payment Methods":["Cash","Bank Accounts","Current Account","Card","Other"],
  "Transfer Purposes":["Stock Move","Service Stock Move","Service Move"],
  "Transport Methods":["Employee","Porter","Other"],
  "Service Types":["Internal Service","Existing Customer Service","External Customer Service"],
  "Product Conditions":["Excellent","Good","Fair","Service"],
  "Service Issue Categories":["Display","Battery","Keyboard","Motherboard","Storage","Memory","Charging","Other"],
  "Expense Categories":["Salary","Rent","Travel","Supplier payment","Service expense","Refund","Withdrawal","Other expense","Authorized adjustment"],
  "Categories":["Laptop","CPU","Monitor","RAM","SSD","Accessories","Keyboard","Mouse","Spare Parts"],
  "Brands":["Lenovo","Dell","HP","Apple","Acer","Asus"],
  "Processor Brands":["Intel","AMD","Apple"],
  "RAM Capacity":["4 GB","8 GB","16 GB","32 GB","64 GB"],
  "RAM Type":["DDR3","DDR4","DDR5","LPDDR4","LPDDR5"],
  "SSD Capacity":["128 GB","256 GB","512 GB","1 TB","2 TB"],
  "SSD Type":["SATA","NVMe"],
  "Touch":["Yes","No"],"Keyboard Backlight":["Yes","No"],
};
export const locationCapabilities=["receiving","sales","service","transfers","collection"];

export function policyTable(name) {
  return Boolean(staffDb().prepare("SELECT 1 FROM sqlite_master WHERE name=? AND type='table'").get(name));
}

export function initializePolicy() {
  const db=staffDb();
  db.exec(`
    CREATE TABLE IF NOT EXISTS workspace_admin_audit (
      id INTEGER PRIMARY KEY, actor INTEGER NOT NULL REFERENCES workspace_users(id), occurred_at INTEGER NOT NULL DEFAULT (unixepoch()),
      module TEXT NOT NULL, action TEXT NOT NULL, reference TEXT NOT NULL, previous TEXT NOT NULL, updated TEXT NOT NULL, reason TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS workspace_employee_policies (
      user_id INTEGER PRIMARY KEY REFERENCES workspace_users(id), permissions TEXT NOT NULL CHECK(json_valid(permissions))
    );
    CREATE TABLE IF NOT EXISTS workspace_role_policies (
      role_id TEXT PRIMARY KEY REFERENCES workspace_roles(id), permissions TEXT NOT NULL CHECK(json_valid(permissions))
    );
    CREATE TABLE IF NOT EXISTS workspace_employee_locations (
      user_id INTEGER NOT NULL REFERENCES workspace_users(id), location_id TEXT NOT NULL REFERENCES workspace_locations(id),
      PRIMARY KEY(user_id,location_id)
    );
    CREATE TABLE IF NOT EXISTS workspace_location_settings (
      location_id TEXT PRIMARY KEY REFERENCES workspace_locations(id), stock_name TEXT UNIQUE NOT NULL,
      status INTEGER NOT NULL, details TEXT NOT NULL CHECK(json_valid(details))
    );
    CREATE TABLE IF NOT EXISTS workspace_master_values (
      group_name TEXT NOT NULL, original TEXT NOT NULL COLLATE NOCASE, value TEXT NOT NULL COLLATE NOCASE,
      position INTEGER NOT NULL, active INTEGER NOT NULL,
      PRIMARY KEY(group_name,original), UNIQUE(group_name,value)
    );
    CREATE TABLE IF NOT EXISTS workspace_admin_settings (
      section TEXT PRIMARY KEY, details TEXT NOT NULL CHECK(json_valid(details))
    );
    CREATE TABLE IF NOT EXISTS workspace_approval_rules (
      kind TEXT NOT NULL, role_id TEXT NOT NULL, enabled INTEGER NOT NULL, threshold INTEGER NOT NULL,
      PRIMARY KEY(kind,role_id)
    );
    CREATE TABLE IF NOT EXISTS workspace_approval_requests (
      id INTEGER PRIMARY KEY, fingerprint TEXT NOT NULL UNIQUE, kind TEXT NOT NULL, actor INTEGER NOT NULL REFERENCES workspace_users(id),
      reference TEXT NOT NULL, reason TEXT NOT NULL, impact INTEGER NOT NULL, status TEXT NOT NULL,
      created_at INTEGER NOT NULL DEFAULT (unixepoch()), decided_at INTEGER, decided_by INTEGER REFERENCES workspace_users(id), decision TEXT
    );
  `);
  return db;
}

export function administrativeAudit(actor,module,action,reference,previous,updated,reason="") {
  initializePolicy().prepare(`
    INSERT INTO workspace_admin_audit (actor,module,action,reference,previous,updated,reason) VALUES (?,?,?,?,?,?,?)
  `).run(actor,module,action,reference,JSON.stringify(previous??null),JSON.stringify(updated??null),reason);
}

const serviceDefault=["Inventory Manager","Warehouse Staff","Service Technician","BLR Store Staff","Chennai Store Staff","Accounts Staff"];
export function rolePolicy(roleId) {
  if(!policyTable("workspace_role_policies"))return undefined;
  const row=staffDb().prepare("SELECT permissions FROM workspace_role_policies WHERE role_id=?").get(roleId);
  return row?JSON.parse(String(row.permissions)):undefined;
}

export function employeePolicy(userId) {
  if(!Number.isSafeInteger(userId)||!policyTable("workspace_employee_policies"))return undefined;
  const row=staffDb().prepare("SELECT permissions FROM workspace_employee_policies WHERE user_id=?").get(userId);
  return row?JSON.parse(String(row.permissions)):undefined;
}

export function workspacePolicy(actor) {
  const id=actor.roleId??(policyTable("workspace_roles")?staffDb().prepare("SELECT id FROM workspace_roles WHERE name=?").get(actor.role)?.id:undefined);
  return employeePolicy(actor.id)??(id?rolePolicy(id):undefined);
}

export function permissionKey(module,action) {return module+":"+action;}

export function hasWorkspacePermission(actor,module,action) {
  if(!actor)return false;
  if(actor.role==="Owner / Super Admin")return true;
  const permissions=workspacePolicy(actor);
  if(permissions)return permissions.includes(permissionKey(module,action));
  if(module==="Administration")return actor.role==="Administrator"&&["View","Create","Edit"].includes(action);
  if(module==="Service & QC"&&serviceDefault.includes(actor.role)) {
    return action==="View"||action==="Create"&&actor.role!=="Accounts Staff"||["Edit","Confirm","Approve","Customer Information","Finance & Account Balances"].includes(action);
  }
  return false;
}

export function canStartWorkspaceOperation(actor,module) {
  return hasWorkspacePermission(actor,module,"View")&&hasWorkspacePermission(actor,module,"Create");
}

export function canConfirmWorkspaceOperation(actor,module) {
  return canStartWorkspaceOperation(actor,module)&&hasWorkspacePermission(actor,module,"Confirm");
}

const aliases={warehouse:"Warehouse",blr:"Bangalore store",chennai:"Chennai store",other:"Other"};
/** @returns {{id:string,name:string,stockName:string,active:boolean,details:{type:string,address:string,phone:string,employee:string,capabilities:string[]}}[]} */
export function locationSettings() {
  if(!policyTable("workspace_locations"))return [];
  const details=policyTable("workspace_location_settings");
  return staffDb().prepare(`
    SELECT l.id,l.name,${details?"s.stock_name,s.status,s.details":"NULL AS stock_name,NULL AS status,NULL AS details"}
    FROM workspace_locations l ${details?"LEFT JOIN workspace_location_settings s ON s.location_id=l.id":""} ORDER BY l.rowid
  `).all().map((row)=>{
    const id=String(row.id);
    return {id,name:String(row.name),stockName:String(row.stock_name??aliases[id]??row.name),
      active:row.status==null||Boolean(row.status),
      details:{type:id==="warehouse"?"Warehouse":id==="other"?"External Service":"Store",
        address:"",phone:"",employee:"",
        capabilities:id==="other"?["service","transfers"]:locationCapabilities,...JSON.parse(String(row.details??"{}"))}};
  });
}

/** @param {string} capability @param {readonly string[]} fallback @returns {string[]} */
export function transactionLocationsFor(capability,fallback) {
  if(!policyTable("workspace_location_settings"))return [...fallback];
  const options=locationSettings();
  return options.filter((location)=>location.active&&location.details.capabilities.includes(capability)).map((location)=>location.stockName);
}

export function resolveWorkspaceLocation(value) {
  const key=String(value??"").trim().toLowerCase();
  return locationSettings().find((item)=>[item.stockName,item.name,item.id].some((name)=>name.toLowerCase()===key))?.stockName;
}

export function employeeLocations(userId) {
  if(!policyTable("workspace_users"))return [];
  const assigned=policyTable("workspace_employee_locations")?staffDb().prepare(
    "SELECT location_id FROM workspace_employee_locations WHERE user_id=?"
  ).all(userId).map((row)=>String(row.location_id)):[];
  const primary=staffDb().prepare("SELECT location_id FROM workspace_users WHERE id=?").get(userId);
  return [...new Set([String(primary?.location_id??""),...assigned].filter(Boolean))];
}

// Owner history views include data from across the workspace and sensitive financial fields.
export function canViewFullWorkspace(actor) {
  if(actor.role==="Owner / Super Admin")return true;
  if(!permissionModules.every(module=>module==="Prices"||hasWorkspacePermission(actor,module,"View"))||
    !sensitivePermissions.every(permission=>hasWorkspacePermission(actor,"Sensitive",permission)))return false;
  const assigned=new Set(employeeLocations(actor.id));
  return locationSettings().filter(location=>location.active).every(location=>assigned.has(location.id));
}

export function canUseLocation(actor,location) {
  if(actor.role==="Owner / Super Admin")return true;
  // Legacy actors without a workspace employee row are used by internal jobs and fixtures.
  const assigned=employeeLocations(actor.id);
  if(!assigned.length)return !actor.locationId;
  return locationSettings().some((site)=>assigned.includes(site.id)&&
    [site.stockName,site.name,site.id].some((value)=>value.toLowerCase()===String(location??"").trim().toLowerCase()));
}

export function masterRows(group,fallback=defaultMaster[group]??[]) {
  const saved=policyTable("workspace_master_values")?staffDb().prepare(
    "SELECT original,value,position,active FROM workspace_master_values WHERE group_name=? ORDER BY position,value"
  ).all(group):[];
  const originals=new Set(saved.map((row)=>String(row.original).toLowerCase()));
  return [...fallback.filter((value)=>!originals.has(value.toLowerCase()))
    .map((value)=>({original:value,value,position:fallback.indexOf(value)*10,active:1})),...saved]
    .map(row=>group==="Customer References"?{...row,value:customerReferenceLabel(String(row.value))}:row)
    .sort((a,b)=>Number(a.position)-Number(b.position)||String(a.value).localeCompare(String(b.value)));
}

export function masterOptions(group,fallback=defaultMaster[group]??[]) {
  const options=masterRows(group,fallback).filter((row)=>row.active).map((row)=>String(row.value));
  return group==="Customer References"?[...new Set(options)]:options;
}

export function masterOriginal(group,value) {
  return String(masterRows(group).find((row)=>String(row.value).toLowerCase()===String(value).toLowerCase())?.original??value);
}

export function adminSettings(section,defaults={}) {
  const row=policyTable("workspace_admin_settings")?staffDb().prepare("SELECT details FROM workspace_admin_settings WHERE section=?").get(section):undefined;
  return {...defaults,...JSON.parse(String(row?.details??"{}"))};
}

export function approvalGate(actor,kind,amount,reference,reason,payload) {
  if(!policyTable("workspace_approval_rules"))return undefined;
  const rule=staffDb().prepare(`
    SELECT enabled,threshold FROM workspace_approval_rules WHERE kind=? AND role_id IN (?, '*')
    ORDER BY role_id='*' LIMIT 1
  `).get(kind,actor.roleId??"");
  if(!rule?.enabled||Math.abs(amount)<Number(rule.threshold))return undefined;
  const fingerprint=createHash("sha256").update(JSON.stringify([actor.id,kind,payload])).digest("hex");
  return transact(()=>{
    const db=initializePolicy();
    const row=db.prepare("SELECT id,status FROM workspace_approval_requests WHERE fingerprint=?").get(fingerprint);
    if(row?.status==="approved")return undefined;
    if(row?.status==="rejected")return `Approval request ${row.id} was rejected. Review the transaction before submitting again.`;
    const id=row?.id??db.prepare(`
      INSERT INTO workspace_approval_requests (fingerprint,kind,actor,reference,reason,impact,status)
      VALUES (?,?,?,?,?,?,'pending')
    `).run(fingerprint,kind,actor.id,reference,reason,Math.abs(amount)).lastInsertRowid;
    return `Approval request ${id} is pending. Keep this transaction open, approve it in Administration, then submit it again.`;
  });
}

export function canViewWorkspaceService(actor) {
  if(!hasWorkspacePermission(actor,"Service & QC","View"))return false;
  if(actor.role==="Owner / Super Admin")return true;
  const policy=workspacePolicy(actor);
  return !policy||["Customer Information","Finance & Account Balances"].every((action)=>hasWorkspacePermission(actor,"Sensitive",action));
}

export function configuredQC(device) {
  return adminSettings("qc",{items:[]}).items.filter((item)=>item.device===device&&item.active)
    .sort((a,b)=>a.position-b.position||a.label.localeCompare(b.label));
}

export function stockSpecificationOptions() {
  const groups={
    Brand:"Brands",Series:"Series",Model:"Models","Processor Brand":"Processor Brands",
    "Processor Generation":"Processor Generations",Variant:"Processor Variants",Processor:"Processor Variants",RAM:"RAM Capacity",
    "RAM Upgrade Option":"RAM Upgrade Options",SSD:"SSD Capacity","SSD Type":"SSD Type","RAM Type":"RAM Type",
    "Screen Size":"Screen Size",Resolution:"Resolution",Touch:"Touch","Keyboard Backlight":"Keyboard Backlight","Keyboard BL":"Keyboard Backlight",
    Graphics:"Graphics",Condition:"Product Conditions",
  };
  return Object.fromEntries(Object.entries(groups).map(([field,group])=>[field,masterOptions(group)]));
}

function referenceDatabase() {
  const db=staffDb();
  db.exec(`CREATE TABLE IF NOT EXISTS workspace_document_references (
    kind TEXT NOT NULL, record_id TEXT NOT NULL, number INTEGER, reference TEXT NOT NULL,
    PRIMARY KEY(kind,record_id), UNIQUE(kind,reference)
  )`);
  return db;
}

export function documentReferences(kind) {
  return new Map(policyTable("workspace_document_references")?
    staffDb().prepare("SELECT record_id,reference FROM workspace_document_references WHERE kind=?").all(kind)
      .map((row)=>[String(row.record_id),String(row.reference)]):[]);
}

export function preserveDocumentReference(kind,id,reference,number=null) {
  referenceDatabase().prepare("INSERT OR IGNORE INTO workspace_document_references VALUES (?,?,?,?)").run(kind,String(id),number,reference);
}

export function assignDocumentReference(kind,id,defaultPrefix,sequence) {
  const db=referenceDatabase();
  const current=db.prepare("SELECT reference FROM workspace_document_references WHERE kind=? AND record_id=?").get(kind,String(id));
  if(current)return String(current.reference);
  const prefix=String(adminSettings("numbering",{})[kind]||defaultPrefix);
  const number=sequence??Number(db.prepare("SELECT coalesce(max(number),0)+1 AS number FROM workspace_document_references WHERE kind=?").get(kind)?.number);
  const reference=prefix+"-"+String(number).padStart(3,"0");
  preserveDocumentReference(kind,id,reference,number);
  return reference;
}

/** @returns {{locations:string[],employees:number[],ledgerEmployees:number[],transferDestinations:number[]}} */
export function paymentAccountScope(account) {
  return {...{locations:[],employees:[],ledgerEmployees:[],transferDestinations:[]},...adminSettings("account-access:"+account,{})};
}

export function accountAvailableTo(account,location,actor) {
  const scope=paymentAccountScope(account.id);
  return (account.location===location||Boolean(account.shared))&&
    (!scope.locations.length||scope.locations.includes(location))&&
    (!actor||actor.role==="Owner / Super Admin"||!scope.employees.length||scope.employees.includes(actor.id));
}

export function savePaymentAccountScope(actor,account,form) {
  if(form.get("saveAccess")!=="yes")return true;
  const locations=[...new Set(form.getAll("accessLocation").map(String))];
  const employees=[...new Set(form.getAll("accessEmployee").map((value)=>Number(value)))];
  if(!locations.every((site)=>locationSettings().some(({stockName})=>stockName===site))||
    !employees.every((id)=>Number.isSafeInteger(id)&&staffDb().prepare("SELECT 1 FROM workspace_users WHERE id=?").get(id)))return false;
  const key="account-access:"+account;
  const previous=paymentAccountScope(account);
  const next={...previous,locations,employees};
  initializePolicy().prepare("INSERT INTO workspace_admin_settings VALUES (?,?) ON CONFLICT(section) DO UPDATE SET details=excluded.details")
    .run(key,JSON.stringify(next));
  administrativeAudit(actor,"Payment Accounts","Configure account access",String(account),previous,next);
  return true;
}
