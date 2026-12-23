import { cleanLaptopRemarks,cleanLaptopRemarkFields } from "./laptop-remarks.mjs";
import { canMoveFaultyQuantity,isServiceMoveLaptop } from "./transfer-eligibility.mjs";
import { canConfirmWorkspaceOperation,administrativeAudit,canUseLocation,hasWorkspacePermission,assignDocumentReference,documentReferences,masterOptions,masterOriginal,masterRows,resolveWorkspaceLocation,transactionLocationsFor } from "./workspace-policy.mjs";
import { randomUUID } from "node:crypto";
import { workspaceSession } from "./admin-workspace.mjs";
import { quantityProducts } from "./quantity-receipts.mjs";
import { permanentDeletionScope, staffDb, transact } from "./staff-db.mjs";
import { validDraftId } from "./stock-drafts.mjs";

export const transferLocations = ["Warehouse","Bangalore store","Chennai store","Other"];
export const transferPurposes = ["Stock Move","Service Stock Move","Service Move"];
export const transferCarrierMethods = ["Employee","Porter","Other"];
const knownStatus = ["On hand","Service","Inspection Pending","Pending QC","Unverified","Outside Service"];

/** @param {unknown} purpose */
export function isServiceTransfer(purpose) {
  return purpose === "Service Move" || purpose === "Service Stock Move";
}

/** @param {string} purpose @param {string} source @param {string} destination */
export function transferPurposeLabel(purpose, source, destination) {
  return purpose === "Service Move" && source !== destination && destination !== "Other" ? "Service Stock Move" : purpose;
}

/** @param {{issues?: unknown; issue?: unknown}} details */
export function transferIssues(details) {
  if (Array.isArray(details.issues)) return details.issues.filter((value) => typeof value === "string");
  return typeof details.issue === "string" && details.issue ? [details.issue] : [];
}

/** @param {{issues?:unknown;issue?:unknown}} details @param {boolean} [keepQC] */
export function transferDisplayIssues(details,keepQC=false) {
  return transferIssues(details).map(issue=>cleanLaptopRemarks(issue,!keepQC)).filter(Boolean);
}

/** @param {unknown} values */
function readIssues(values) {
  if (!Array.isArray(values) || !values.length || values.length > 20) return [];
  const issues = values.map((value) => clean(value,1000));
  return issues.every(Boolean) ? issues : [];
}

function initializeTransfers() {
  staffDb().exec(`
    CREATE TABLE IF NOT EXISTS workspace_transfers (
      id INTEGER PRIMARY KEY, request_id TEXT UNIQUE NOT NULL, created_by INTEGER NOT NULL REFERENCES workspace_users(id),
      status TEXT NOT NULL CHECK(status IN ('In Transit','Partially Received','Received','Discrepancy','Cancelled')),
      purpose TEXT NOT NULL, departed_on TEXT NOT NULL, source TEXT NOT NULL, destination TEXT NOT NULL,
      dispatch TEXT NOT NULL CHECK(json_valid(dispatch)), dispatched_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS workspace_transfer_items (
      transfer_id INTEGER NOT NULL REFERENCES workspace_transfers(id), line INTEGER NOT NULL,
      kind TEXT NOT NULL CHECK(kind IN ('laptop','quantity')), stock_id TEXT NOT NULL, category TEXT NOT NULL, faulty INTEGER NOT NULL,
      sent INTEGER NOT NULL CHECK(sent>0), received INTEGER NOT NULL DEFAULT 0 CHECK(received>=0 AND received<=sent),
      snapshot TEXT NOT NULL CHECK(json_valid(snapshot)), PRIMARY KEY (transfer_id,line)
    );
    CREATE INDEX IF NOT EXISTS workspace_transfer_stock ON workspace_transfer_items(kind,stock_id);
    CREATE TABLE IF NOT EXISTS workspace_transfer_events (
      id INTEGER PRIMARY KEY, transfer_id INTEGER NOT NULL REFERENCES workspace_transfers(id), request_id TEXT UNIQUE NOT NULL,
      type TEXT NOT NULL, occurred_on TEXT NOT NULL, user_id INTEGER NOT NULL REFERENCES workspace_users(id),
      recorded_at INTEGER NOT NULL, details TEXT NOT NULL CHECK(json_valid(details))
    );
    CREATE TABLE IF NOT EXISTS workspace_transfer_service (
      token TEXT PRIMARY KEY REFERENCES inventory_units(token), transfer_id INTEGER NOT NULL REFERENCES workspace_transfers(id),
      custodian TEXT NOT NULL, issue TEXT NOT NULL, status TEXT NOT NULL, updated_at INTEGER NOT NULL
    );
  `);
}

/** @param {string} table */
export function transferTable(table) {
  return Boolean(staffDb().prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table));
}

/** @param {unknown} value */
export function transferLocation(value) {
  const key = String(value ?? "").toLowerCase();
  if (key === "blr store") return "Bangalore store";
  return transferLocations.find((location) => location.toLowerCase() === key) ?? resolveWorkspaceLocation(value) ?? "";
}

/** @param {unknown} value @param {number} max */
function clean(value,max) {
  return typeof value === "string" && value.trim().length <= max ? value.trim() : "";
}

/** @param {unknown} value */
function dateOnly(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0,10) === value;
}

/** @param {string} token */
function hasOpenService(token) {
  return transferTable("workspace_service_jobs") && Boolean(staffDb().prepare(`
    SELECT 1 FROM workspace_service_jobs WHERE device_id=? AND kind='Internal Service' AND status NOT IN ('Service Done','Deleted')
  `).get(`token:${token.toLowerCase()}`));
}

/** @param {Record<string,any>|undefined} token @param {string} purpose @param {string} source */
export function tokenTransferIssue(token,purpose,source) {
  if (!token) return "Token not found.";
  const movingService=purpose==="Stock Move"&&isServiceMoveLaptop(token.status,token.fields.Condition);
  if (!movingService&&hasOpenService(String(token.token))) return "This laptop is assigned to an open service job.";
  if (token.status === "Sold") return "Already sold.";
  if (token.status === "In Transit") return "Already in transit.";
  if (token.status === "Reserved") return "Reserved for a customer.";
  if (!knownStatus.includes(token.status)) return "Unavailable for transfer.";
  if (transferLocation(token.location) !== source) return token.location ? `Currently at ${token.location}.` : "Source location is unverified.";
  if (!movingService && !isServiceTransfer(purpose) &&
    (token.status !== "On hand" || !["Excellent","Good","Fair"].includes(token.fields.Condition))) return "Requires QC clearance for a regular transfer.";
  return "";
}

export function transferLaptopStock() {
  const db = staffDb();
  const custody = transferTable("workspace_transfer_service")
    ? "LEFT JOIN workspace_transfer_service c ON c.token=u.token AND c.status<>'Returned'" : "";
  const rows = /** @type {{token:string,serial:string,status:string,location:string|null,source_fields:string|null,remarks:string,custodian:string|null}[]} */ (db.prepare(`
    SELECT u.token,u.serial,u.status,u.location,u.source_fields,u.remarks,${custody ? "c.custodian" : "NULL"} AS custodian
    FROM inventory_units u ${custody}
    WHERE u.status IS NOT 'Receipt voided' ORDER BY CAST(u.token AS INTEGER),u.token
  `).all());
  return rows.map(({source_fields,...unit}) => ({
    ...unit,remarks:cleanLaptopRemarks(unit.remarks,unit.status==="On hand"),
    fields:cleanLaptopRemarkFields(JSON.parse(source_fields ?? "{}"),unit.status==="On hand"),
  }));
}

/** @typedef {{kind:string,id:string,quantity:number,faulty?:boolean,issues?:string[],remarks?:string}} TransferLine */
/** @typedef {{request:string,purpose:string,date:string,source:string,destination:string,items: TransferLine[],issue?:string,issues?:string[],issuesByToken?:boolean,sentThrough?:string,carrier?:string,outsideDestination?:string,outsidePurpose?:string}} TransferInput */

/** @param {string} session @param {TransferInput} input */
export function dispatchTransfer(session,input) {
  if(input&&masterRows("Transfer Purposes",transferPurposes).some((row)=>row.active&&(row.value===input.purpose||row.original===input.purpose)))
    input={...input,purpose:masterOriginal("Transfer Purposes",input.purpose)};
  else return {error:"Choose an active stock move purpose."};
  if (!input || !validDraftId(input.request) || !dateOnly(input.date) ||
    !transactionLocationsFor("transfers",transferLocations).includes(input.source) || !transactionLocationsFor("transfers",transferLocations).includes(input.destination) ||
    !Array.isArray(input.items) || !input.items.length || input.items.length>100) return {error:"Check the transfer purpose, dates, locations and products."};
  const sameSite=input.source===input.destination;
  const local=input.purpose==="Service Move"&&sameSite;
  const outside=!sameSite&&input.destination==="Other";
  if(sameSite&&!local)return {error:"Select a different destination."};
  if(input.purpose==="Service Move"&&!local&&!outside)return {error:"Choose the current location or Other for a Service Move."};
  const outsideService=outside&&isServiceTransfer(input.purpose);
  const outsideDestination=outsideService?String(input.outsideDestination??"").trim():"";
  const outsidePurpose=outsideService?String(input.outsidePurpose??"").trim():"";
  if(outsideService&&(!outsideDestination||!outsidePurpose||outsideDestination.length>150||outsidePurpose.length>300))
    return {error:"Enter the outside destination and purpose."};
  const carrier = local ? "" : clean(input.carrier,150);
  const sentThrough = local ? "" : String(input.sentThrough ?? "");
  if (!local && (!masterOptions("Transport Methods",transferCarrierMethods).includes(sentThrough) || !carrier)) return {error:"Select how the stock is being sent and enter the carrier’s name."};
  const service = isServiceTransfer(input.purpose);
  const issues = readIssues(input.issues ?? [input.issue]);
  const issuesByToken=input.issuesByToken===true;
  if (service && (!issuesByToken&&!issues.length || input.items.some((item) => item?.kind !== "laptop"))) {
    return {error:`${input.purpose} requires laptop tokens and at least one reported issue.`};
  }
  return transact(() => {
    const owner = workspaceSession(session);
    if (!canConfirmWorkspaceOperation(owner,"Stock Operations")||
        !canUseLocation(owner,input.source)||!canUseLocation(owner,input.destination))return {error:"Stock move confirmation access is required at both locations."};
    initializeTransfers();
    const db = staffDb();
    let includesService=false;
    const deletions = permanentDeletionScope("stock-move");
    if (deletions.hasRequest(input.request)) return {error:"This move was permanently deleted."};
    const previous = db.prepare("SELECT id,created_by FROM workspace_transfers WHERE request_id=?").get(input.request);
    if (previous) return previous.created_by===owner.id ? {id:Number(previous.id)} : {error:"Start a new transfer."};
    const laptops = new Map(transferLaptopStock().map((item) => [item.token.toLowerCase(),item]));
    const products = new Map(quantityProducts().map((item) => [item.id,item]));
    const custody=db.prepare("SELECT * FROM workspace_transfer_service WHERE token=?");
    const openJob=transferTable("workspace_service_jobs")?db.prepare(`
      SELECT id,status,version,intake,device FROM workspace_service_jobs WHERE device_id=? AND kind='Internal Service'
      AND status NOT IN ('Service Done','Deleted','Delivered','Returned Without Repair')`):null;
    const keys = new Set();
    const items = [];
    for (const selection of input.items) {
      if (!selection || !["laptop","quantity"].includes(selection.kind) || !clean(selection.id,100) ||
          !Number.isInteger(selection.quantity) || selection.quantity<1 || selection.quantity>10000) return {error:"Check product IDs and quantities."};
      const key = `${selection.kind}:${selection.id.toLowerCase()}:${selection.kind==="quantity" && !!selection.faulty}`;
      if (keys.has(key)) return {error:`Duplicate stock selection: ${selection.id}.`};
      keys.add(key);
      if (selection.kind === "laptop") {
        const laptop = laptops.get(selection.id.toLowerCase());
        const issue = tokenTransferIssue(laptop,input.purpose,input.source);
        if (issue || !laptop || selection.quantity!==1) return {error:`Token ${selection.id}: ${issue || "quantity must be one."}`};
        const existingService=input.purpose==="Stock Move"&&isServiceMoveLaptop(laptop.status,laptop.fields.Condition);
        const selectedIssues=issuesByToken?readIssues(selection.issues):issues;
        if(issuesByToken&&selection.issues?.length&&!selectedIssues.length)return {error:`Check the reported issues for token ${laptop.token}.`};
        const markedForService=input.purpose==="Stock Move"&&!existingService&&issuesByToken&&selectedIssues.length>0;
        const movingService=existingService||markedForService;
        const laptopIssues=service||movingService?selectedIssues:[];
        if((service||movingService)&&!laptopIssues.length)return {error:`Confirm at least one issue for token ${laptop.token}.`};
        const job=movingService?openJob?.get(`token:${laptop.token.toLowerCase()}`):undefined;
        if(job&&(job.status==="Outside Service"||input.destination==="Other"||
          transferLocation(JSON.parse(String(job.intake)).location)!==input.source)) {
          return {error:`Token ${laptop.token}: resolve the open service job’s custody before moving this laptop.`};
        }
        includesService ||= movingService;
        items.push({kind:"laptop",id:laptop.token,category:"Laptop",quantity:1,faulty:false,snapshot:{
          ...laptop,issue:laptopIssues.join("\n"),issues:issuesByToken?laptopIssues:undefined,
          previousCustody:service||movingService?custody.get(laptop.token) ?? null:null,
          movingService,markedForService,job:job?{...job,event:randomUUID()}:undefined,
        }});
      } else {
        const product = products.get(selection.id);
        const available = (selection.faulty ? product?.faulty : product?.balances)?.[input.source] ?? 0;
        if (!product || (selection.faulty && !canMoveFaultyQuantity(product.category)) || available<selection.quantity) {
          return {error:`Insufficient stock for ${selection.id} at the source location.`};
        }
        const quantityIssues=selection.faulty||product.serviceHold
          ? [...new Set((Array.isArray(selection.issues)?selection.issues:product.issues??[]).map(issue=>String(issue).trim()).filter(Boolean))]
          : [];
        if(quantityIssues.length>20||quantityIssues.some(issue=>issue.length>150||/[|·\r\n]/.test(issue)))
          return {error:`Enter up to 20 issues for ${product.id}, one per line and up to 150 characters each.`};
        items.push({kind:"quantity",id:product.id,category:product.category,quantity:selection.quantity,faulty:!!selection.faulty,
          snapshot:{name:product.name,fields:product.specifications,issues:quantityIssues,remarks:clean(selection.remarks,1000)}});
      }
    }

    const reportedIssues=issuesByToken
      ? [...new Set(items.flatMap(item=>item.snapshot.issues ?? []))]
      : service||includesService?issues:[];
    const dispatch = { issue:reportedIssues.join("\n"), issues:reportedIssues, sentThrough, carrier, includesService, issuesByToken, ...(outsideService?{outsideDestination,outsidePurpose}:{}) };
    const highest = Number(db.prepare("SELECT coalesce(max(id),0) AS highest FROM workspace_transfers").get()?.highest);
    const id = Math.max(highest,deletions.highest())+1;
    db.prepare("INSERT INTO workspace_transfers VALUES (?,?,?,?,?,?,?,?,?,unixepoch())")
      .run(id,input.request,owner.id,"Received",input.purpose,input.date,input.source,input.destination,JSON.stringify(dispatch));
    registerTransferNumbers();
    const series=db.prepare("SELECT number FROM workspace_transfer_numbers WHERE transfer_id=?").get(id);
    assignDocumentReference(transferNumberKind(input.purpose),id,transferPrefixes.get(input.purpose)??"Move",transferPrefixes.has(input.purpose)?Number(series?.number):undefined);
    const insert=db.prepare("INSERT INTO workspace_transfer_items VALUES (?,?,?,?,?,?,?,?,?)");
    const move=db.prepare("UPDATE inventory_units SET status=?,location=?,source_fields=?,updated_at=unixepoch() WHERE token=?");
    items.forEach((item,index) => {
      insert.run(id,index+1,item.kind,item.id,item.category,Number(item.faulty),item.quantity,item.quantity,JSON.stringify(item.snapshot));
      if(item.kind!=="laptop")return;
      const fields={...item.snapshot.fields};
      const markForService=service||item.snapshot.markedForService;
      if(markForService) fields.Condition="Service";
      move.run(markForService?"Service":item.snapshot.status,local ? item.snapshot.location : input.destination,JSON.stringify(fields),item.id);
      if(service || item.snapshot.movingService) saveCustody(item.id,id,input.destination,item.snapshot.issue,"Service");
      const job=item.snapshot.job;
      if(job){
        db.prepare("UPDATE workspace_service_jobs SET intake=json_set(intake,'$.location',?),device=json_set(device,'$.location',?),version=version+1 WHERE id=?")
          .run(input.destination,input.destination,job.id);
        const event={id:job.event,action:"move",actor:owner.name,at:Date.now(),status:job.status,
          detail:{date:input.date,from:input.source,location:input.destination},
          issues:(item.snapshot.issues ?? issues).filter(problem=>!/^qc pending$/i.test(problem)).map(problem=>({problem,repair:"",parts:""}))};
        db.prepare("INSERT INTO workspace_service_events VALUES(?,?,?,?)").run(job.event,job.id,owner.id,JSON.stringify(event));
      }
    });
    recordTransferEvent(id,`dispatch:${input.request}`,"Dispatch",input.date,owner.id,dispatch);
    recordTransferEvent(id,`receive:${input.request}`,"Receive",input.date,owner.id,{receiver:owner.name});
    return {id};
  });
}

/** @param {string} token @param {number} id @param {string} custodian @param {string} issue @param {string} status */
function saveCustody(token,id,custodian,issue,status){
  staffDb().prepare(`INSERT INTO workspace_transfer_service VALUES(?,?,?,?,?,unixepoch())
    ON CONFLICT(token) DO UPDATE SET transfer_id=excluded.transfer_id,custodian=excluded.custodian,
      issue=excluded.issue,status=excluded.status,updated_at=excluded.updated_at`).run(token,id,custodian,issue,status);
}

/** @param {number} id @param {string} request @param {string} type @param {string} date @param {number} user @param {unknown} details */
function recordTransferEvent(id,request,type,date,user,details){
  staffDb().prepare("INSERT INTO workspace_transfer_events VALUES(NULL,?,?,?,?,?,unixepoch(),?)")
    .run(id,request,type,date,user,JSON.stringify(details));
}

const transferPrefixes = new Map([
  ["Stock Move","Mov"],["Service Stock Move","SMove"],["Service Move","SMoveO"],
]);

function transferNumbers() {
  const db=staffDb();
  const rows=transferTable("workspace_transfer_numbers")
    ? db.prepare("SELECT transfer_id AS id,purpose,number FROM workspace_transfer_numbers ORDER BY purpose,number").all()
    : [];
  const known=new Set(rows.map(({id})=>id));
  const highest=new Map();
  for(const {purpose,number} of rows)highest.set(purpose,number);
  if(transferTable("workspace_transfers")) {
    for(const {id,purpose} of db.prepare("SELECT id,purpose FROM workspace_transfers ORDER BY id").all()) {
      if(known.has(id))continue;
      const number=(highest.get(purpose)??0)+1;
      highest.set(purpose,number);
      rows.push({id,purpose,number});
    }
  }
  return rows;
}

function registerTransferNumbers() {
  const db=staffDb();
  db.exec(`CREATE TABLE IF NOT EXISTS workspace_transfer_numbers (
    transfer_id INTEGER PRIMARY KEY, purpose TEXT NOT NULL, number INTEGER NOT NULL, UNIQUE(purpose,number)
  )`);
  const insert=db.prepare("INSERT INTO workspace_transfer_numbers VALUES (?,?,?) ON CONFLICT(transfer_id) DO NOTHING");
  for(const {id,purpose,number} of transferNumbers())insert.run(id,purpose,number);
}

export function transferNumberKind(purpose) {
  if(purpose==="Service Stock Move")return "serviceStockMove";
  if(purpose==="Service Move")return "serviceMove";
  return purpose==="Stock Move"?"stockMove":"customTransfer";
}

export function stockTransferReferences() {
  const references=Object.fromEntries(["stockMove","serviceStockMove","serviceMove","customTransfer"].map((kind)=>[kind,documentReferences(kind)]));
  return new Map(transferNumbers().map(({id,purpose,number})=>[
    Number(id),references[transferNumberKind(purpose)].get(String(id))??`${transferPrefixes.get(String(purpose))??"Mov"}-${String(number).padStart(3,"0")}`,
  ]));
}

/** @param {string} session @param {FormData} form */
export function editStockMove(session,form) {
  const id=Number(form.get("transfer"));
  const version=Number(form.get("version"));
  const date=String(form.get("date")??"");
  const submittedIssues=form.getAll("issue");
  const reason=clean(form.get("reason"),500);
  const sentThrough=String(form.get("sentThrough")??"");
  const carrier=clean(form.get("carrier"),150);
  if(!Number.isSafeInteger(id)||id<1||!Number.isSafeInteger(version)||version<0||!dateOnly(date)||!reason) {
    return {error:"Enter a valid date and reason."};
  }
  return transact(()=>{
    const owner=workspaceSession(session);
    if(!hasWorkspacePermission(owner,"Stock Operations","Edit"))return {error:"Stock move edit access is required."};
    const db=staffDb();
    if(!transferTable("workspace_transfers"))return {error:"Move not found."};
    const move=db.prepare("SELECT purpose,status,departed_on,dispatch,request_id,source,destination FROM workspace_transfers WHERE id=?").get(id);
    if(!move||!masterRows("Transfer Purposes",transferPurposes).some((row)=>row.original===move.purpose)||move.status!=="Received")return {error:"This move cannot be edited."};
    if(!canUseLocation(owner,move.source)||!canUseLocation(owner,move.destination))return {error:"Access is required at both move locations."};
    const before=JSON.parse(String(move.dispatch));
    const outside=move.destination==="Other"&&move.source!==move.destination;
    const outsideDestination=outside?String(form.get("outsideDestination")??before.outsideDestination??"").trim():"";
    const outsidePurpose=outside?String(form.get("outsidePurpose")??before.outsidePurpose??"").trim():"";
    if(outside&&(before.outsideDestination||before.outsidePurpose||outsideDestination||outsidePurpose)&&
      (!outsideDestination||!outsidePurpose||outsideDestination.length>150||outsidePurpose.length>300))
      return {error:"Enter the outside destination and purpose."};
    const service=isServiceTransfer(move.purpose)||before.includesService===true;
    const local=isServiceTransfer(move.purpose) && move.source===move.destination;
    if(!local && (!masterOptions("Transport Methods",transferCarrierMethods).includes(sentThrough)||!carrier))return {error:"Select how the stock was sent and enter the carrier’s name."};
    const issues=before.issuesByToken===true?transferIssues(before):service?readIssues(submittedIssues):[];
    if(service&&!issues.length)return {error:"Enter at least one reported laptop issue."};
    const issue=issues.join("\n");
    if(date===move.departed_on&&(!service||JSON.stringify(issues)===JSON.stringify(transferIssues(before)))&&sentThrough===before.sentThrough&&carrier===before.carrier&&outsideDestination===(before.outsideDestination??"")&&outsidePurpose===(before.outsidePurpose??""))return {id};
    const latest=db.prepare("SELECT max(id) AS id FROM workspace_transfer_events WHERE transfer_id=? AND type='Correction'").get(id);
    if(version!==Number(latest?.id??0))return {error:"This move was edited. Reload it before saving."};
    if(service && JSON.stringify(issues)!==JSON.stringify(transferIssues(before))) {
      const tokens=db.prepare("SELECT stock_id FROM workspace_transfer_items WHERE transfer_id=? AND kind='laptop' AND (? OR json_extract(snapshot,'$.movingService')=1)").all(id,Number(isServiceTransfer(move.purpose)));
      if(tokens.some(({stock_id})=>hasOpenService(String(stock_id)))) return {error:"A laptop already has an open service job. Update its issues in Service & QC."};
      const changed=db.prepare(`SELECT 1 FROM workspace_transfer_items i LEFT JOIN workspace_transfer_service c ON c.token=i.stock_id
        WHERE i.transfer_id=? AND i.kind='laptop' AND (? OR json_extract(i.snapshot,'$.movingService')=1)
        AND (c.transfer_id IS NOT ? OR c.status<>'Service') LIMIT 1`).get(id,Number(isServiceTransfer(move.purpose)),id);
      if(changed)return {error:"A service record changed after this move. Edit its current record instead."};
      db.prepare("UPDATE workspace_transfer_service SET issue=?,updated_at=unixepoch() WHERE transfer_id=?").run(issue,id);
    }
    const after={...before,issue,issues,sentThrough:local?"":sentThrough,carrier:local?"":carrier,...(outside?{outsideDestination,outsidePurpose}:{})};
    db.prepare("UPDATE workspace_transfers SET departed_on=?,dispatch=? WHERE id=?").run(date,JSON.stringify(after),id);
    recordTransferEvent(id,`correction:${move.request_id}:${version}`,"Correction",date,owner.id,{reason,previous:{date:move.departed_on,issue:before.issue,issues:transferIssues(before),sentThrough:before.sentThrough,carrier:before.carrier,outsideDestination:before.outsideDestination,outsidePurpose:before.outsidePurpose},updated:{date,issue:after.issue,issues:after.issues,sentThrough:after.sentThrough,carrier:after.carrier,outsideDestination:after.outsideDestination,outsidePurpose:after.outsidePurpose}});
    return {id};
  });
}

/** @param {string} session @param {FormData} form */
export function deleteStockMove(session,form) {
  const id=Number(form.get("transfer"));
  const reason=clean(form.get("reason"),500);
  if(!Number.isSafeInteger(id)||id<1||!reason)return {error:"Select a reason to delete this move."};
  return transact(()=>{
    const owner=workspaceSession(session);
    if(!hasWorkspacePermission(owner,"Stock Operations","Reverse"))return {error:"Stock move reversal access is required."};
    const db=staffDb();
    if(!transferTable("workspace_transfers"))return {error:"Move not found."};
    const deletions = permanentDeletionScope("stock-move");
    if (deletions.has(id)) return {id};
    const move=db.prepare("SELECT * FROM workspace_transfers WHERE id=?").get(id);
    if(!move||!masterRows("Transfer Purposes",transferPurposes).some((row)=>row.original===move.purpose))return {error:"Move not found."};
    if(!canUseLocation(owner,move.source)||!canUseLocation(owner,move.destination))return {error:"Access is required at both move locations."};
    if(move.status==="Cancelled")return {id};
    if(move.status!=="Received")return {error:"This move has not completed."};
    const lines=db.prepare("SELECT * FROM workspace_transfer_items WHERE transfer_id=? ORDER BY line").all(id);
    const products=new Map(quantityProducts().map((item)=>[item.id,item]));
    const lastReceipt=db.prepare("SELECT recorded_at FROM workspace_transfer_events WHERE transfer_id=? AND type='Receive' ORDER BY id DESC LIMIT 1").get(id);
    const service=isServiceTransfer(move.purpose);
    for(const line of lines){
      if(line.kind==="quantity"){
        const product=products.get(String(line.stock_id));
        const balance=(line.faulty?product?.faulty:product?.balances)?.[String(move.destination)]??0;
        if(balance<Number(line.received))return {error:`Insufficient destination stock to undo ${line.stock_id}.`};
        continue;
      }
      const initial=JSON.parse(String(line.snapshot));
      if(initial.job){
        const job=db.prepare("SELECT version,status FROM workspace_service_jobs WHERE id=?").get(initial.job.id);
        if(!job||Number(job.version)!==Number(initial.job.version)+1||job.status!==initial.job.status)
          return {error:`The service job for token ${line.stock_id} changed after this move.`};
      }else if(hasOpenService(String(line.stock_id)))return {error:`Token ${line.stock_id} has an open service job.`};
      const unit=db.prepare("SELECT status,location,updated_at FROM inventory_units WHERE token=?").get(line.stock_id);
      const later=db.prepare("SELECT 1 FROM workspace_transfer_items i JOIN workspace_transfers t ON t.id=i.transfer_id WHERE i.stock_id=? AND i.kind='laptop' AND t.id>? AND t.status<>'Cancelled'").get(line.stock_id,id);
      const custody=db.prepare("SELECT transfer_id,status FROM workspace_transfer_service WHERE token=?").get(line.stock_id);
      if(!unit||later||transferLocation(unit.location)!==move.destination||unit.status!==(service||initial.markedForService?"Service":initial.status)||
         Number(unit.updated_at)>Number(lastReceipt?.recorded_at??0)|| ((service||initial.movingService) && (custody?.transfer_id!==id||custody.status!=="Service"))){
        return {error:`Token ${line.stock_id} changed after this move and cannot be restored automatically.`};
      }
    }
    for(const line of lines){
      if(line.kind!=="laptop")continue;
      const initial=JSON.parse(String(line.snapshot));
      db.prepare("UPDATE inventory_units SET status=?,location=?,source_fields=?,updated_at=unixepoch() WHERE token=?")
        .run(initial.status,initial.location,JSON.stringify(initial.fields),line.stock_id);
      if(initial.job){
        db.prepare("UPDATE workspace_service_jobs SET intake=?,device=?,version=version+1 WHERE id=?")
          .run(initial.job.intake,initial.job.device,initial.job.id);
        db.prepare("DELETE FROM workspace_service_events WHERE id=? AND job_id=?").run(initial.job.event,initial.job.id);
      }
      if(service||initial.movingService){
        const before=initial.previousCustody;
        if(before) db.prepare("UPDATE workspace_transfer_service SET transfer_id=?,custodian=?,issue=?,status=?,updated_at=? WHERE token=?")
          .run(before.transfer_id,before.custodian,before.issue,before.status,before.updated_at,line.stock_id);
        else db.prepare("DELETE FROM workspace_transfer_service WHERE token=? AND transfer_id=?").run(line.stock_id,id);
      }
    }
    if (db.prepare("SELECT 1 FROM workspace_transfer_service WHERE transfer_id=?").get(id)) {
      throw new Error("This move still has linked service custody.");
    }
    registerTransferNumbers();
    administrativeAudit(owner.id,"Stock Operations","Delete move",String(id),null,{
      date:move.departed_on,location:move.source,destination:move.destination,reason,token:lines.map(line=>line.stock_id).join(", "),
    });
    deletions.save(id,String(move.request_id));
    db.prepare("DELETE FROM workspace_transfer_events WHERE transfer_id=?").run(id);
    db.prepare("DELETE FROM workspace_transfer_items WHERE transfer_id=?").run(id);
    db.prepare("DELETE FROM workspace_transfers WHERE id=?").run(id);
    return {id};
  });
}
