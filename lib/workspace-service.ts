import { chennaiOriginNote,cleanLaptopRemarks,cleanLaptopRemarkFields,qcPendingNote } from "./laptop-remarks.mjs";
import { administrativeAudit, accountAvailableTo,assignDocumentReference,masterRows,canUseLocation,canViewWorkspaceService,configuredQC,hasWorkspacePermission,workspacePolicy,transactionLocationsFor } from "./workspace-policy.mjs";
import { randomUUID } from "node:crypto";
import { permanentDeletionScope, staffDb, transact } from "./staff-db.mjs";
import { quantityProducts } from "./quantity-receipts.mjs";
import { salePaymentAccounts, saleTableExists } from "./workspace-sales.mjs";
import { salePartSpecifications } from "./sale-component-changes.mjs";
import { transferIssues, transferLocation } from "./stock-transfers.mjs";
import { componentCapacity, installedCapacity, knownComponentCapacity, laptopPartCompatible, ramGeneration } from "./component-capacity.mjs";
import {
  allowedOperations, componentActions, correctionFields, custodyFields, dateToday, externalFields, intakeFields, internalIntakeFields, serviceQcFields, serviceIssueTextError, stockInServiceTask, internalSpecFields, issueOutcomes, laptopPartActions, laptopPartTypes, serviceLocations, stageFields,
  type Component, type Device, type Field, type Issue, type Job, type LaptopPartChange, type Operation, type Payment, type Photo, type ServiceEvent, type ServiceIssue, type ServiceType, type Values,
} from "./service-workflow";

const owner = "Owner / Super Admin";
export const serviceRoles = [owner, "Inventory Manager", "Warehouse Staff", "Service Technician", "BLR Store Staff", "Chennai Store Staff", "Accounts Staff"];
type Actor = { id: number; name: string; role: string; roleId?:string; locationId?:string };
type Laptop = { updated_at?:number; remarks?:string; token: string; serial: string; status: string; location: string | null; source_fields: string | null };

function initialize() {
  const db = staffDb();
  db.exec(`
    CREATE TABLE IF NOT EXISTS workspace_service_jobs (
      id TEXT PRIMARY KEY, kind TEXT NOT NULL, status TEXT NOT NULL, device_id TEXT NOT NULL,
      device TEXT NOT NULL CHECK(json_valid(device)), intake TEXT NOT NULL CHECK(json_valid(intake)),
      version INTEGER NOT NULL, creator INTEGER NOT NULL REFERENCES workspace_users(id)
    );
    CREATE INDEX IF NOT EXISTS workspace_service_device ON workspace_service_jobs(device_id, status);
    CREATE UNIQUE INDEX IF NOT EXISTS workspace_service_open_device_v2 ON workspace_service_jobs(device_id)
      WHERE status NOT IN ('Delivered','Returned Without Repair','Deleted') AND NOT(kind='Internal Service' AND status='Service Done');
    CREATE TABLE IF NOT EXISTS workspace_service_events (
      id TEXT PRIMARY KEY, job_id TEXT NOT NULL REFERENCES workspace_service_jobs(id),
      actor_id INTEGER NOT NULL REFERENCES workspace_users(id), payload TEXT NOT NULL CHECK(json_valid(payload))
    );
    CREATE INDEX IF NOT EXISTS workspace_service_event_job ON workspace_service_events(job_id);
    CREATE TABLE IF NOT EXISTS workspace_service_stock (
      event_id TEXT NOT NULL REFERENCES workspace_service_events(id), product_id TEXT NOT NULL,
      location TEXT NOT NULL, bucket TEXT NOT NULL CHECK(bucket IN ('usable','faulty')), delta INTEGER NOT NULL CHECK(delta<>0)
    );
    CREATE TABLE IF NOT EXISTS workspace_service_photos (
      id TEXT PRIMARY KEY, job_id TEXT NOT NULL REFERENCES workspace_service_jobs(id),
      name TEXT NOT NULL, mime TEXT NOT NULL, bytes BLOB NOT NULL
    );
  `);
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='index' AND name='workspace_service_open_device'").get()) {
    db.exec("DROP INDEX IF EXISTS workspace_service_open_device");
  }
  return db;
}

type JobRow = Omit<Job, "device" | "intake" | "deviceId" | "latestService"> & { device: string; intake: string; device_id: string; latest_service?:string; work_events?:string; inspection_events?:string };
function parseJob({ device, intake, device_id, latest_service, work_events, inspection_events, ...row }: JobRow): Job {
  const workDone = work_events ? summarizeServiceWork(JSON.parse(work_events) as ServiceEvent[]) : undefined;
  return { ...row, deviceId: device_id, device: JSON.parse(device), intake: JSON.parse(intake),
    latestService:latest_service ? JSON.parse(latest_service) : undefined, workDone,
    expectedCompletion:inspection_events ? effectiveEvents(JSON.parse(inspection_events)).filter((event)=>event.action==="inspect").at(-1)?.detail.expected : undefined };
}

function summarizeServiceWork(events: ServiceEvent[]) {
  const resolutions = new Map<string,Pick<ServiceIssue,"outcome" | "notes">>();
  for (const event of effectiveEvents(events)) {
    for (const {id,outcome,notes} of event.issueUpdates ?? []) {
      resolutions.set(id,{outcome,notes:notes?.trim() || resolutions.get(id)?.notes});
    }
  }
  return [...resolutions.values()].flatMap(({outcome,notes}) => outcome === "Done" && notes ? [notes] : []);
}

export function listServiceJobs(includeExpected=false) {
  return (initialize().prepare(`
    SELECT j.*, ${includeExpected?`(
      SELECT json_group_array(json(e.payload) ORDER BY e.rowid) FROM workspace_service_events e
      WHERE e.job_id=j.id AND json_extract(e.payload,'$.action') IN ('inspect','correct')
    ) AS inspection_events,`:""} CASE WHEN j.kind='Internal Service' THEN (
      SELECT json_extract(e.payload,'$.detail') FROM workspace_service_events e
      WHERE e.job_id=j.id AND json_extract(e.payload,'$.action') IN ('work','complete')
      ORDER BY json_extract(e.payload,'$.detail.date') DESC,json_extract(e.payload,'$.action')='work' DESC,e.rowid DESC LIMIT 1
    ) END AS latest_service, CASE WHEN j.kind='Internal Service' THEN (
      SELECT json_group_array(json(e.payload) ORDER BY e.rowid) FROM workspace_service_events e
      WHERE e.job_id=j.id AND json_extract(e.payload,'$.action') IN ('work','complete','correct')
    ) END AS work_events, (
      SELECT group_concat(json_extract(part.value,'$.donorToken')) FROM workspace_service_events e,
        json_each(e.payload,'$.laptopParts') part WHERE e.job_id=j.id
    ) AS partSourceTokens FROM workspace_service_jobs j
    WHERE j.status<>'Deleted'
    ORDER BY coalesce(json_extract(latest_service,'$.date'),json_extract(j.intake,'$.date')) DESC,j.rowid DESC
  `).all() as JobRow[]).map(parseJob);
}

export function qcResults(jobIds:string[]) {
  if(!jobIds.length)return new Map<string,ServiceEvent>();
  const entries=staffDb().prepare(`
    SELECT job_id,payload FROM workspace_service_events
    WHERE job_id IN (SELECT value FROM json_each(?))
      AND json_extract(payload,'$.action') IN ('qc','correct','qc-reversed')
    ORDER BY rowid
  `).all(JSON.stringify(jobIds)) as {job_id:string;payload:string}[];
  const events=new Map<string,ServiceEvent[]>();
  for(const entry of entries){
    const list=events.get(entry.job_id) ?? [];
    list.push(JSON.parse(entry.payload) as ServiceEvent);
    events.set(entry.job_id,list);
  }
  return new Map([...events].flatMap(([id,list])=>{
    const latest=effectiveEvents(list).findLast(event=>event.action==="qc"||event.action==="qc-reversed");
    return latest?.action==="qc"?[[id,latest] as const]:[];
  }));
}

export function serviceJob(id: string) {
  const db = initialize();
  const row = db.prepare("SELECT * FROM workspace_service_jobs WHERE id=?").get(id) as JobRow | undefined;
  if (!row) return null;
  const events = (db.prepare("SELECT payload FROM workspace_service_events WHERE job_id=? ORDER BY rowid").all(id) as {payload: string}[]).map(({ payload }) => JSON.parse(payload) as ServiceEvent);
  return { job: parseJob(row), events, photos: db.prepare("SELECT id,name FROM workspace_service_photos WHERE job_id=? ORDER BY rowid").all(id) as Photo[] };
}

const serviceStockIssueFilters = [
  {key:"qc-pending",label:"QC Pending",pattern:/\b(?:pending\s+qc|qc\s+(?:is\s+)?pending)\b/i},
  {key:"motherboard",label:"Motherboard (MB) issue",pattern:/\b(?:mother\s*board|main\s*board|m\s*\.\s*b|mb)\b/i},
  {key:"parts",label:"Parts repair issue",pattern:/^(?:parts?|parts? repair(?: issue)?)$/i},
  {key:"sundharam",label:"With Sundharam",pattern:/\bsundh?aram\b/i},
  {key:"paint",label:"Paint",pattern:/\b(?:paint(?:ed|ing)?|repaint(?:ed|ing)?)\b/i},
  {key:"manju",label:"With Manju",pattern:/\bmanju\b/i},
] as const;

const outsideServiceStock=(unit:{site?:string;status?:string|null})=>unit.site==="Other"||unit.status==="Outside Service";
const pendingInstallationNote=/^os installation(?:\s*[-–—:]?\s*pending)?$/i;
const issueTextKey=(text:string)=>text.trim().toLowerCase().replace(/\s+/g," ");

export function serviceStockIssues(value:string|undefined,unit:{site?:string;status?:string|null}) {
  const outside=outsideServiceStock(unit);
  const issues=new Map<string,{key:string;label:string}>();
  const notes=splitIssueNotes(value);
  if(unit.status==="Pending QC"&&!outside)notes.push("QC Pending");
  for(const note of notes) {
    if(pendingInstallationNote.test(note)||chennaiOriginNote.test(note))continue;
    const matches=serviceStockIssueFilters.filter(issue=>issue.pattern.test(note));
    for(const {key,label} of matches) {
      if(key==="qc-pending"&&outside)continue;
      if((key==="manju"||key==="sundharam")&&!outside)continue;
      issues.set(key,{key,label});
    }
    if(!matches.length) {
      const key="issue:"+issueTextKey(note);
      issues.set(key,{key,label:note});
    }
  }
  return issues.size?[...issues.values()]:[{key:"unrecorded",label:"No issue recorded"}];
}

export function matchesServiceStockIssue(notes:Map<string,string>|undefined,unit:{token:string;site:string;status:string|null},key:string|undefined) {
  if(!notes||!key)return true;
  return serviceStockIssues(notes.get(unit.token),unit).some(issue=>issue.key===key||key==="other"&&issue.key.startsWith("issue:"));
}

export function serviceDisplayNote(job:Pick<Job,"kind"|"status">,value:string|undefined) {
  if (job.kind!=="Internal Service") return value || "";
  if(job.status==="QC Pending")return (value || "").split(/\s*(?:\||·|\n)\s*/)
    .map(note=>pendingInstallationNote.test(note.trim())?stockInServiceTask:note).join(" · ");
  if(job.status!=="Outside Service")return value || "";
  return (value || "").split(/\s*(?:\||·|\n)\s*/).filter(note=>
    !/^(?:os installation|qc|pending qc)(?:\s*[-–—:]?\s*(?:pending|done|completed))?$/i.test(note.trim())).join(" · ");
}

function splitIssueNotes(value:string|undefined) {
  return (value || "").split(/\s*(?:\||·|\n)\s*/).map(note=>note.trim()).filter(Boolean);
}

function openServiceNotes(value:string|undefined) {
  return splitIssueNotes(value?.replaceAll(","," · ")).filter(note=>
    !/^return(?:ed)? from\b/i.test(note) && !chennaiOriginNote.test(note) &&
    !/^(?:(?:no (?:re)?paint|(?:re)?paint(?:ing|ed)?\s+(?:done|completed|finished)|(?:done|completed) (?:re)?paint(?:ing|ed)?))$/i.test(note));
}

type TokenIssueStock = {token:string;remarks:string;status?:string|null;site?:string;fields?:Record<string,string>};

export function serviceStockNotes(units:readonly TokenIssueStock[],includeStatus=true) {
  const notes=new Map(units.map(unit=>{
    const text=[...openServiceNotes(unit.remarks),...splitIssueNotes(unit.fields?.["Service Issues"]),
      includeStatus&&unit.status==="Pending QC"&&!outsideServiceStock(unit)?stockInServiceTask:undefined].filter(Boolean).join(" · ");
    return [unit.token,splitIssueNotes(outsideServiceStock(unit)
      ? serviceDisplayNote({kind:"Internal Service",status:"Outside Service"},text) : text).filter(note=>!pendingInstallationNote.test(note)&&!chennaiOriginNote.test(note)).join(" · ")];
  }));
  if(!notes.size)return notes;
  const remaining=new Set(notes.keys());
  const jobs=listServiceJobs().filter(job=>job.kind==="Internal Service"&&job.status!=="Service Done"&&Boolean(job.device.token&&remaining.delete(job.device.token)));
  const eventsByJob=serviceEventsByJob(jobs);
  for(const job of jobs) {
    const token=job.device.token!;
    const events=eventsByJob.get(job.id) ?? [];
    const issues=serviceIssues(job,events);
    const removed=new Set(events.flatMap(event=>event.removedIssues ?? []).map(issueTextKey));
    const completed=new Set(issues.filter(issue=>issue.outcome==="Done").map(issue=>issueTextKey(issue.problem)));
    const issueNotes=[
      ...issues.filter(issue=>issue.outcome!=="Done").map(issue=>issue.problem),
      ...openServiceNotes(job.latestService?.remaining),...openServiceNotes(job.intake.remarks),notes.get(token),
      includeStatus&&job.status==="QC Pending"?"QC Pending":undefined,
    ].flatMap(value=>splitIssueNotes(serviceDisplayNote(job,value)));
    const pending=new Set(issues.filter(issue=>issue.outcome!=="Done").map(issue=>issueTextKey(issue.problem)));
    const distinct=new Map(issueNotes.filter(note=>{
      const key=issueTextKey(note);
      return !chennaiOriginNote.test(note)&&!completed.has(key)&&(!removed.has(key)||pending.has(key));
    }).map(note=>[issueTextKey(note),note]));
    notes.set(token,[...distinct.values()].join(" · "));
  }
  return notes;
}

export function splitServiceRemarks(remarks:string,issues:string[]) {
  const keys=new Set(issues.map(issueTextKey));
  const lines=remarks.split(/\s*(?:\||·|\n|,)\s*/);
  const isIssue=(line:string)=>keys.has(issueTextKey(line))||keys.has("qc pending")&&pendingInstallationNote.test(line.trim());
  const moved=lines.filter(isIssue);
  return {
    issues:moved.filter(line=>!pendingInstallationNote.test(line.trim())),
    remarks:moved.length?lines.filter(line=>!isIssue(line)).filter(Boolean).join(" · "):remarks,
  };
}

export function tokenIssueEditor(unit:TokenIssueStock,includeLegacyRemarks=true) {
  const db=initialize();
  const active=db.prepare(`SELECT id,version,status FROM workspace_service_jobs WHERE device_id=? AND kind='Internal Service'
    AND status NOT IN ('Service Done','Deleted') ORDER BY rowid DESC LIMIT 1`).get(`token:${unit.token.toLowerCase()}`) as {id:string;version:number;status:string}|undefined;
  const issues=[...new Map(splitIssueNotes(serviceStockNotes([{...unit,remarks:active||includeLegacyRemarks?unit.remarks:""}],false).get(unit.token)).map(issue=>[issueTextKey(issue),issue])).values()];
  const remarks=cleanLaptopRemarks(unit.remarks,unit.status==="On hand"||unit.status==="Sold");
  return {active,issues,remarks:includeLegacyRemarks?splitServiceRemarks(remarks,issues).remarks:remarks,
    version:JSON.stringify([active?.id,active?.version,issues])};
}

// Called within the inventory details transaction.
export function editTokenIssues(actor:Pick<Actor,"id"|"role">,unit:TokenIssueStock,form:FormData,remarks:string,reason:string,includeLegacyRemarks:boolean) {
  const current=tokenIssueEditor(unit,includeLegacyRemarks);
  const removed=form.getAll("removeServiceIssue").map(String);
  const added=form.getAll("addServiceIssue").map(value=>String(value).trim());
  if(form.get("serviceIssueVersion")!==current.version||removed.some(issue=>!current.issues.includes(issue)))
    return {error:"Service issues changed. Reload and review the token."};
  if(added.length>30)return {error:"Update up to 30 service issues at a time."};
  const deleted=new Set(removed.map(issueTextKey));
  const remaining=new Set(current.issues.map(issueTextKey).filter(key=>!deleted.has(key)));
  for(const [index,issue] of added.entries()){
    const key=issueTextKey(issue);
    const error=serviceIssueTextError(issue)||(remaining.has(key)?"This description is already listed.":"");
    if(error)return {error:`Service issue ${index+1}: ${error}`};
    remaining.add(key);
  }
  const legacy=includeLegacyRemarks?splitServiceRemarks(unit.remarks,current.issues).issues:[];
  const misplacedOrigin=splitIssueNotes(unit.fields?.["Service Issues"]).some(note=>chennaiOriginNote.test(note));
  if(!removed.length&&!added.length&&!legacy.length&&!misplacedOrigin)return {remarks};
  const cleanRemarks=cleanLaptopRemarks(remarks,unit.status==="On hand"||unit.status==="Sold");
  const updatedRemarks=includeLegacyRemarks?splitServiceRemarks(cleanRemarks,current.issues).remarks:cleanRemarks;
  const savedIssues=new Map([...splitIssueNotes(unit.fields?.["Service Issues"]),...legacy]
    .filter(issue=>!deleted.has(issueTextKey(issue))&&!chennaiOriginNote.test(issue)).map(issue=>[issueTextKey(issue),issue]));
  if(!current.active)for(const issue of added)savedIssues.set(issueTextKey(issue),issue);
  const issueNotes=[...savedIssues.values()].join(" · ");
  if(issueNotes.length>2000)return {error:"Keep the token issues within 2,000 characters."};
  if(updatedRemarks.length>2000)return {error:"Keep the token remarks and issues within 2,000 characters."};
  if(current.active&&(removed.length||added.length)) {
    const author=staffDb().prepare("SELECT name FROM workspace_users WHERE id=?").get(actor.id);
    record(current.active.id,randomUUID(),{...actor,name:String(author?.name ?? "")},{action:"issues-edit",status:current.active.status,detail:{reason,date:dateToday()},
      removedIssues:removed,issues:added.map(problem=>({problem,repair:"",parts:""}))});
    staffDb().prepare("UPDATE workspace_service_jobs SET version=version+1 WHERE id=?").run(current.active.id);
  }
  return {remarks:updatedRemarks,issueNotes};
}

export function servicePhoto(id: string) {
  return initialize().prepare("SELECT p.mime,p.bytes,json_extract(j.intake,'$.location') AS location FROM workspace_service_photos p JOIN workspace_service_jobs j ON j.id=p.job_id WHERE p.id=?").get(id) as { mime: string; bytes: Uint8Array;location:string } | undefined;
}

function fieldsFor(laptop: Laptop): Values {
  return JSON.parse(laptop.source_fields ?? "{}");
}

function inventoryDevice(laptop: Laptop): Device {
  const fields = fieldsFor(laptop);
  return {
    key: laptop.token, token: laptop.token, serial: laptop.serial, brand: fields.Brand, model: fields.Model ?? "", series: fields.Series,
    specifications: ["Processor", "Variant", "RAM", "SSD", "Graphics"].map((key) => fields[key]).filter(Boolean).join(" / "),
    condition: fields.Condition, inventoryStatus:laptop.status, location: transferLocation(laptop.location) || laptop.location || undefined, warranty: fields.Warranty || fields["Warranty Until"] || fields["Warranty Expiry"],
  };
}

function importedLaptopHistory(token = "") {
  if (!saleTableExists("workspace_import_batches") || !saleTableExists("workspace_import_rows")) return [];
  const rows = staffDb().prepare(`
    SELECT row.source_row,row.normalized FROM workspace_import_rows row
    JOIN workspace_import_batches batch ON batch.id=row.batch_id
    WHERE batch.approved_at IS NOT NULL AND row.sheet='INOUT' AND row.kind='history'
      AND (?='' OR instr(lower(coalesce(json_extract(row.normalized,'$."Token NO."'),json_extract(row.normalized,'$."Token No."'))),?)>0)
    ORDER BY coalesce(json_extract(row.normalized,'$.Date'),'') DESC,row.source_row DESC
  `).all(token,token) as {source_row:number;normalized:string}[];
  return rows.map((row) => {
    const fields = JSON.parse(row.normalized) as Values;
    const tokens = (fields["Token NO."] ?? fields["Token No."] ?? "").split(/[,;\n]/)
      .map((token) => token.trim().toLowerCase().replace(/^(\d+)\.0+$/,"$1"));
    return { id:`workbook-${row.source_row}`,fields,tokens };
  });
}

export function internalServiceMoveRequired(device: Device) {
  return /^(excellent|good|fair)$/i.test(device.condition?.trim() ?? "");
}

export function lookupServiceDevices(type: ServiceType, query: string, exact = false, mode: "model" | "customer" | "any" = "any", customerName = ""): Device[] {
  if (!query.trim() || type === "External Customer Service") return [];
  const db = staffDb();
  const search = query.trim();
  if (type === "Internal Service") {
    const token = /^token\s*#?\s*(\d+)$/i.exec(search)?.[1];
    const rows = db.prepare(`
      SELECT token,serial,status,location,source_fields FROM inventory_units
      WHERE status IN ('On hand','Service','Inspection Pending','Pending QC','Unverified')
      AND ${exact || token ? "token=?" : "instr(lower(token),lower(?))>0"}
      ORDER BY token=? DESC,token LIMIT 25
    `).all(token ?? search,token ?? search) as Laptop[];
    return rows.map(inventoryDevice);
  }
  const results: Device[] = [];
  const digits = search.replace(/\D/g, "");
  const customerFilter = !exact && mode === "model" ? customerName.trim() : "";
  const hasSales = saleTableExists("workspace_sale_lines");
  const activeSales = saleTableExists("workspace_sale_voids") ? "AND s.id NOT IN (SELECT sale_id FROM workspace_sale_voids)" : "";
  if (hasSales) {
    const linkedReturns = saleTableExists("workspace_inventory_returns") &&
      db.prepare("SELECT 1 FROM pragma_table_info('workspace_inventory_returns') WHERE name='sale_id'").get();
    const sold = db.prepare(`
      WITH sale_devices AS (
        SELECT sale_id,stock_id,snapshot,0 AS replacement FROM workspace_sale_lines WHERE kind='laptop'
        ${linkedReturns ? `UNION ALL SELECT sale_id,replacement_token,'{}',1 FROM workspace_inventory_returns
          WHERE sale_id IS NOT NULL AND replacement_token IS NOT NULL` : ""}
      )
      SELECT s.id,s.sold_on,s.location AS sale_location,s.customer_snapshot,l.snapshot,l.replacement,u.token,u.serial,u.status,u.location,u.source_fields
      FROM sale_devices l JOIN workspace_sales s ON l.sale_id=s.id JOIN inventory_units u ON u.token=l.stock_id
      WHERE u.status='Sold'
      ${activeSales}
      AND ${exact ? "u.token=?" : mode === "model" ? `instr(lower(coalesce(json_extract(l.snapshot,'$.name'),'') || ' ' || coalesce(json_extract(u.source_fields,'$.Brand'),'') || ' ' || coalesce(json_extract(u.source_fields,'$.Model'),'')),lower(?))>0` : mode === "customer" ? `instr(lower(json_extract(s.customer_snapshot,'$.name')),lower(?))>0` : `(instr(lower(u.token),lower(?)) OR instr(lower(coalesce(nullif(json_extract(l.snapshot,'$.serial'),''),u.serial)),lower(?))
        OR instr(lower(json_extract(s.customer_snapshot,'$.name')),lower(?)) OR (?<>'' AND instr(json_extract(s.customer_snapshot,'$.phone'),?)))`}
      ${customerFilter ? "AND instr(lower(json_extract(s.customer_snapshot,'$.name')),lower(?))>0" : ""}
      ORDER BY s.id DESC LIMIT 25
    `).all(...(exact || mode !== "any" ? [search] : [search,search,search,digits,digits]),...(customerFilter ? [customerFilter] : [])) as (Laptop & {
      id:number; sold_on:string; sale_location:string; customer_snapshot:string; snapshot:string; replacement:number;
    })[];
    for (const row of sold) {
      if (results.some(({ token }) => token === row.token)) continue;
      const customer = JSON.parse(row.customer_snapshot);
      const snapshot = JSON.parse(row.snapshot);
      const device = inventoryDevice(row);
      results.push({ ...device, serial: snapshot.serial || device.serial, model: device.model || snapshot.name,
        specifications: snapshot.configuration || device.specifications, condition: snapshot.condition || device.condition,
        customer: customer.name === "Customer details unavailable" ? undefined : customer.name, phone: customer.phone, customerLocation: customer.location,
        purchase: `SALE-${row.id} · ${row.sold_on} · ${row.sale_location}${row.replacement ? " · Replacement" : ""}`, warranty: snapshot.warranty || device.warranty });
    }
  }
  const legacySales = importedLaptopHistory(exact ? search.toLowerCase() : "").filter(({fields}) =>
    /^sold$/i.test(fields["To Location"]?.trim() ?? "") || /^(sale|sales|sold)$/i.test(fields["IN / OUT"]?.trim() ?? ""));
  const legacyMatches = new Map<string,Values>();
  for (const {fields,tokens} of legacySales) for (const token of tokens) {
    if (!legacyMatches.has(token)) legacyMatches.set(token,fields);
  }
  const imported = db.prepare(`
    SELECT token,serial,status,location,source_fields FROM inventory_units WHERE status='Sold'
    AND ${exact ? "token=?" : mode === "model" ? `instr(lower(coalesce(json_extract(source_fields,'$.Brand'),'') || ' ' || coalesce(json_extract(source_fields,'$.Model'),'')),lower(?))>0` : mode === "customer" ? `instr(lower(coalesce(json_extract(source_fields,'$.Customer'),json_extract(source_fields,'$."Customer Name"'))),lower(?))>0` : "(instr(lower(token),lower(?)) OR instr(lower(serial),lower(?)) OR instr(lower(coalesce(json_extract(source_fields, '$.Customer'),json_extract(source_fields, '$.\"Customer Name\"'))),lower(?)) OR (?<>'' AND instr(coalesce(json_extract(source_fields, '$.Phone'),json_extract(source_fields, '$.\"Contact Number\"')),?)))"}
    ${customerFilter && hasSales ? `AND NOT EXISTS (
      SELECT 1 FROM workspace_sale_lines l JOIN workspace_sales s ON s.id=l.sale_id
      WHERE l.kind='laptop' AND l.stock_id=inventory_units.token ${activeSales}
    )` : ""}
    ORDER BY token ${customerFilter ? "" : "LIMIT 25"}
  `).all(...(exact || mode !== "any" ? [search] : [search,search,search,digits,digits])) as Laptop[];
  if (!exact && mode !== "model") {
    const getSold = db.prepare("SELECT token,serial,status,location,source_fields FROM inventory_units WHERE token=? AND status='Sold'");
    for (const [token,fields] of legacyMatches) {
      if (imported.length >= 25) break;
      const name = fields["Customer Name"] ?? "";
      const phone = fields["Phone Number"] ?? "";
      if (name.toLowerCase().includes(search.toLowerCase()) || (mode === "any" && digits && phone.replace(/\D/g,"").includes(digits))) {
        const row = getSold.get(token) as Laptop | undefined;
        if (row && !imported.some((item) => item.token === row.token)) imported.push(row);
      }
    }
  }
  for (const row of imported) {
    if (results.some(({ token }) => token === row.token)) continue;
    const fields = fieldsFor(row);
    const sale = legacyMatches.get(row.token.toLowerCase());
    const customer = sale?.["Customer Name"] || fields.Customer || fields["Customer Name"];
    if (customerFilter && !customer?.toLowerCase().includes(customerFilter.toLowerCase())) continue;
    const purchase = [fields["Invoice Number"],fields["Sale Date"] || sale?.Date?.split("T")[0],sale?.["From Location"]].filter(Boolean).join(" · ");
    results.push({ ...inventoryDevice(row), customer,
      phone: sale?.["Phone Number"] || fields.Phone || fields["Phone Number"] || fields["Contact Number"], purchase,
      warranty: sale?.Warranty || inventoryDevice(row).warranty });

  }
  return results.slice(0,25);
}

export function deviceHistory(device: Device) {
  const id = device.token ? `token:${device.token.toLowerCase()}` : device.key;
  if (!id) return [];
  const recorded = (initialize().prepare("SELECT id,status,intake FROM workspace_service_jobs WHERE device_id=? AND status<>'Deleted' ORDER BY rowid DESC LIMIT 15")
    .all(id) as { id:string; status:string; intake:string }[])
    .map(({ id,status,intake }) => {const detail=JSON.parse(intake) as Values;return {id,status,date:detail.date,location:detail.location,imported:false};});
  const token = device.token?.toLowerCase();
  const imported = token ? importedLaptopHistory(token).filter(({fields,tokens}) => tokens.includes(token)
    && [fields["IN / OUT"],fields.Status,fields["From Location"],fields["To Location"]].some((value) => /\b(service|repair|qc)\b/i.test(value ?? "")))
    .slice(0,10).map(({id,fields}) => ({
      id,status:[fields["IN / OUT"],fields.Status].filter(Boolean).join(" · ") || "Service",
      date:fields.Date?.split("T")[0] || "", location:fields["To Location"]||fields["From Location"]||"", imported:true,
    })) : [];
  return [...recorded,...imported];
}

class ServiceValidation extends Error {}
function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new ServiceValidation(message);
}
export function serviceError(error: unknown) {
  if (error instanceof ServiceValidation) return error.message;
  throw error;
}

function text(form: FormData, name: string, max = 3000) {
  const value = form.get(name);
  check(value == null || typeof value === "string", "Check the submitted fields.");
  const result = (value ?? "").trim();
  check(result.length <= max, "A field exceeds its maximum length.");
  return result;
}

const dateValid = (value: string) => /^\d{4}-\d\d-\d\d$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value;
export function paise(value: string) {
  return value ? Math.round(Number(value) * 100) : 0;
}
function validate(value: string, field: Field) {
  check(value || !field.required, `Enter ${field.label.toLowerCase()}.`);
  if (!value) return;
  check(field.kind !== "money" || /^\d{1,8}(?:\.\d{1,2})?$/.test(value), `Enter a valid amount for ${field.label.toLowerCase()}.`);
  check(field.kind !== "date" || dateValid(value), `Enter a valid ${field.label.toLowerCase()}.`);
  check(field.kind !== "choice" || field.options?.includes(value), `Select a valid ${field.label.toLowerCase()}.`);
}
function values(form: FormData, fields: readonly Field[]) {
  return Object.fromEntries(fields.map((field) => {
    const value = text(form, field.name, field.kind === "long" ? 3000 : 200);
    validate(value, field);
    return [field.name, value];
  }));
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function record(job: string, request: string, actor: Actor, details: Omit<ServiceEvent, "id" | "actor" | "at">): ServiceEvent {
  const event = { ...details, id: request, actor: actor.name, at: Date.now() };
  staffDb().prepare("INSERT INTO workspace_service_events VALUES(?,?,?,?)").run(request,job,actor.id,JSON.stringify(event));
  return event;
}

export function queueStockInService(actor:Actor,{token,receipt,date,location,remarks}:{
  token:string;receipt:string;date:string;location:string;remarks:string;
}) {
  const laptop = inventoryLaptop(token);
  check(laptop && laptop.status==="Pending QC" && laptop.location===location,"The received laptop is unavailable for QC.");
  createPendingQCJob(actor,laptop,{date,location,remarks,problem:stockInServiceTask,stockReceipt:receipt});
}

function createPendingQCJob(actor:Actor,laptop:Laptop,intake:Values) {
  const db = initialize();
  const id = "SVC-"+randomUUID().replaceAll("-","").slice(0,20).toUpperCase();
  db.prepare("INSERT INTO workspace_service_jobs VALUES(?,'Internal Service','QC Pending',?,?,?,1,?)")
    .run(id,`token:${laptop.token.toLowerCase()}`,JSON.stringify(inventoryDevice(laptop)),JSON.stringify(intake),actor.id);
  assignDocumentReference("service",id,"SVC");
  record(id,randomUUID(),actor,{action:"receive",status:"QC Pending",detail:intake});
  return id;
}

export function pendingTransferIssues(token:string): string[] {
  if (!saleTableExists("workspace_transfer_service")) return [];
  const row = staffDb().prepare(`
    SELECT t.dispatch,i.snapshot FROM workspace_transfer_service s
    JOIN workspace_transfers t ON t.id=s.transfer_id
    LEFT JOIN workspace_transfer_items i ON i.transfer_id=s.transfer_id AND i.stock_id=s.token AND i.kind='laptop'
    WHERE s.token=? AND s.status='Service' AND t.status='Received'
  `).get(token);
  if(!row)return [];
  const dispatch=JSON.parse(String(row.dispatch));
  return dispatch.issuesByToken===true&&row.snapshot
    ? transferIssues(JSON.parse(String(row.snapshot)))
    : transferIssues(dispatch);
}

export function receiveService(actor: Actor, type: ServiceType, form: FormData) {
  const id = text(form, "id");
  check(/^SVC-[0-9A-F]{20}$/.test(id), "Open a new receiving form.");
  check(canViewWorkspaceService(actor)&&hasWorkspacePermission(actor,"Service & QC","Create"), "Receiving access is required.");
  const customer = type !== "Internal Service";
  const receiving=transactionLocationsFor("service",serviceLocations);
  check(masterRows("Service Types").some((row)=>row.original===type&&row.active),"Choose an active service type.");
  const intake=values(form,customer?intakeFields.map((field)=>field.name==="location"?{...field,options:receiving}:field):internalIntakeFields);
  if (!customer) intake.date = dateToday();
  const custody = customer ? values(form, custodyFields) : {};
  return transact(() => {
    const db = initialize();
    check(!permanentDeletionScope("service-job").has(id),"This service record was permanently deleted. Open a new receiving form.");
    const previous = db.prepare("SELECT creator FROM workspace_service_jobs WHERE id=?").get(id);
    if (previous) {
      check(previous.creator === actor.id, "Open a new receiving form.");
      return id;
    }
    let device: Device;
    let deviceId: string;
    if (type === "External Customer Service") {
      const external = values(form, externalFields);
      check(/^[+()\d .-]{7,25}$/.test(external.phone) && external.phone.replace(/\D/g,"").length >= 7, "Enter a valid customer contact number.");
      external.phone = external.phone.replace(/\D/g,"");
      device = { ...external, key: "", customer: external.customer, phone: external.phone, model: external.model, serial: text(form,"serial",80), specifications: external.specifications };
      const match = device.serial ? db.prepare(`
        SELECT device_id FROM workspace_service_jobs WHERE kind='External Customer Service'
        AND lower(json_extract(device,'$.serial'))=lower(?) AND json_extract(device,'$.phone')=? ORDER BY rowid DESC LIMIT 1
      `).get(device.serial, device.phone) : undefined;
      deviceId = String(match?.device_id ?? `DEV-${randomUUID().replaceAll("-","").slice(0,16).toUpperCase()}`);
      device.key = deviceId;
    } else {
      const selected = lookupServiceDevices(type, text(form,"device"), true)[0];
      check(selected?.token, "Select an eligible laptop from the lookup.");
      device = selected;
      deviceId = `token:${device.token!.toLowerCase()}`;
      if (customer) {
        device.customer ||= text(form,"fallbackCustomer",200);
        device.phone ||= text(form,"fallbackPhone",25);
        check(device.customer && device.phone, "Enter the customer name and contact number for this older sale.");
        check(device.phone.replace(/\D/g,"").length >= 7, "Enter a valid customer contact number.");
      } else {
        check(!internalServiceMoveRequired(device),
          "Mark this laptop for service using Service Move Others before opening a job.");
        const location = transferLocation(device.location);
        check(transactionLocationsFor("service",[...serviceLocations]).includes(location), "The laptop needs a verified stock location to start service.");
        intake.location = location;
      }
    }
    check(canUseLocation(actor,intake.location)&&transactionLocationsFor("service",[...serviceLocations]).includes(intake.location),"This location is unavailable for your service role.");
    check(!db.prepare(`SELECT 1 FROM workspace_service_jobs WHERE device_id=? AND status NOT IN ('Delivered','Returned Without Repair','Deleted') AND NOT(kind='Internal Service' AND status='Service Done')`).get(deviceId),
      "This device already has an open service job.");
    db.prepare("INSERT INTO workspace_service_jobs VALUES(?,?,'Received',?,?,?,1,?)")
      .run(id,type,deviceId,JSON.stringify(device),JSON.stringify({ ...intake, ...custody }),actor.id);
    assignDocumentReference("service",id,"SVC");
    if (!customer) updateInternal(device.token!, "Service");
    const issues = customer ? undefined : pendingTransferIssues(device.token!).map((problem) => ({problem,repair:"",parts:""}));
    record(id,randomUUID(),actor,{ action:"receive",status:"Received",detail:customer ? {...intake,...custody} : {problem:intake.problem,remarks:intake.remarks},issues });
    return id;
  });
}

// Called inside the token inventory transaction.
export function reportInventoryIssues(actor:Actor,token:string,location:string,descriptions:string[],disposition:"service"|"sale") {
  const db=initialize();
  const laptop=inventoryLaptop(token);
  check(laptop&&transferLocation(laptop.location)===location,"This laptop’s location changed.");
  const deviceId=`token:${token.toLowerCase()}`;
  check(!db.prepare(`SELECT 1 FROM workspace_service_jobs WHERE device_id=? AND status NOT IN
    ('Delivered','Returned Without Repair','Deleted','Service Done')`).get(deviceId),"This laptop already has an open service job.");
  const fields=fieldsFor(laptop);
  const before=splitIssueNotes(fields["Service Issues"]);
  const issues=[...new Map([...before,...descriptions].map(description=>[issueTextKey(description),description])).values()];
  check(issues.join(" · ").length<=2000,"Keep the total issue descriptions within 2,000 characters.");

  if(disposition==="sale"){
    fields["Service Issues"]=issues.join(" · ");
    db.prepare("UPDATE inventory_units SET source_fields=?,updated_at=unixepoch() WHERE token=?").run(JSON.stringify(fields),token);
    administrativeAudit(actor.id,"Inventory","Record issues for sale",token,{issues:before},{location,issues},"Keep available for sale");
    return;
  }

  const id="SVC-"+randomUUID().replaceAll("-","").slice(0,20).toUpperCase();
  const date=dateToday();
  const device=inventoryDevice(laptop);
  db.prepare("INSERT INTO workspace_service_jobs VALUES(?,'Internal Service','Received',?,?,?,1,?)")
    .run(id,deviceId,JSON.stringify(device),JSON.stringify({date,location}),actor.id);
  assignDocumentReference("service",id,"SVC");
  record(id,randomUUID(),actor,{action:"receive",status:"Received",detail:{date,location,inventoryDisposition:"Service"},
    issues:issues.map(problem=>({problem,repair:"",parts:""}))});
  if(Object.hasOwn(fields,"Service Issues")){
    delete fields["Service Issues"];
    db.prepare("UPDATE inventory_units SET source_fields=? WHERE token=?").run(JSON.stringify(fields),token);
  }
  updateInternal(token,"Service");
  return id;
}

function updateInternal(token: string, status: string, detail?: Values, receivingLocation?:string) {
  const db = staffDb();
  const laptop = inventoryLaptop(token);
  check(laptop && ["On hand","Service","Inspection Pending","Pending QC","Unverified","Outside Service"].includes(laptop.status),
    "The inventory laptop is unavailable or its custody changed.");
  const fields = fieldsFor(laptop);
  fields.Condition = detail?.condition || "Service";
  if (receivingLocation) fields.Location = receivingLocation;
  for (const {name} of internalSpecFields) if (detail?.[name]) fields[name] = detail[name];
  const serial = detail?.serial || laptop.serial;
  if (status === "On hand") {
    check(serial && serial !== "-" && serial.length <= 80, "A valid serial number is required to pass internal QC.");
    check(!db.prepare("SELECT 1 FROM inventory_units WHERE token<>? AND serial=? COLLATE NOCASE AND status IS NOT 'Receipt voided'").get(token,serial),
      "That serial number belongs to another inventory laptop.");
  }
  db.prepare("UPDATE inventory_units SET status=?,serial=?,source_fields=?,remarks=?,location=?,updated_at=unixepoch() WHERE token=?")
    .run(status,serial,JSON.stringify(cleanLaptopRemarkFields(fields,status==="On hand")),
      cleanLaptopRemarks(laptop.remarks,status==="On hand"),receivingLocation ?? laptop.location,token);
  if (status === "On hand" && saleTableExists("workspace_inspection_tasks")) {
    db.prepare("UPDATE workspace_inspection_tasks SET status='Completed' WHERE token=?").run(token);
  }
  if (status === "On hand" && saleTableExists("workspace_transfer_service")) {
    db.prepare("UPDATE workspace_transfer_service SET status='Returned',updated_at=unixepoch() WHERE token=?").run(token);
  }
}

function inventoryLaptop(token:string) {
  return staffDb().prepare("SELECT token,serial,status,location,source_fields,remarks,updated_at FROM inventory_units WHERE token=?").get(token) as Laptop | undefined;
}

export function currentInternalSpecs(job: Job): Values {
  if (job.kind !== "Internal Service" || !job.device.token) return {};
  const laptop = inventoryLaptop(job.device.token);
  if (!laptop) return {};
  return {...fieldsFor(laptop),serial:laptop.serial};
}

function rows(form: FormData, name: string, max = 30) {
  const list = form.getAll(name);
  check(list.length <= max && list.every((value) => typeof value === "string" && value.length <= 3000), "Check the submitted rows.");
  return (list as string[]).map((value) => value.trim());
}

export function serviceIssues(job:Job, events:ServiceEvent[]): ServiceIssue[] {
  const issues = new Map<string,ServiceIssue>();
  const removedIds = new Set<string>();
  const removedProblems = new Set<string>();
  const reported = job.intake.stockReceipt ? stockInServiceTask : job.intake.problem;
  if (reported&&!chennaiOriginNote.test(reported.trim())) issues.set("reported",{id:"reported",problem:reported,outcome:"Pending"});
  for (const event of effectiveEvents(events)) {
    const removed=new Set(event.removedIssues?.map(issueTextKey));
    for(const key of removed)removedProblems.add(key);
    for(const [id,issue] of issues)if(removed.has(issueTextKey(issue.problem))){
      issues.delete(id);
      removedIds.add(id);
    }
    for (const [index,entry] of (event.issues ?? []).entries()) {
      if(chennaiOriginNote.test(entry.problem.trim())||job.intake.stockReceipt&&pendingInstallationNote.test(entry.problem.trim()))continue;
      const duplicate = [...issues.values()].some((issue) => issue.problem.trim().toLowerCase() === entry.problem.trim().toLowerCase());
      if (!duplicate) {
        const id = `${event.id}:${index}`;
        issues.set(id,{id,problem:entry.problem,outcome:"Pending"});
      }
    }
    for (const update of event.issueUpdates ?? []) {
      if(!removedIds.has(update.id)&&!chennaiOriginNote.test(update.problem.trim()))issues.set(update.id,{...update,problem:issues.get(update.id)?.problem ?? update.problem});
    }

  }
  if(job.kind==="Internal Service"&&job.status==="QC Pending"&&job.device.token){
    const laptop=inventoryLaptop(job.device.token);
    if(laptop){
      const known=new Set([...issues.values()].map(issue=>issueTextKey(issue.problem)));
      const pending=[...openServiceNotes(laptop.remarks),...splitIssueNotes(fieldsFor(laptop)["Service Issues"]),
        ...pendingTransferIssues(laptop.token)];
      for(const problem of pending){
        const key=issueTextKey(problem);
        if(!key||known.has(key)||removedProblems.has(key)||qcPendingNote.test(problem)||
          pendingInstallationNote.test(problem)||chennaiOriginNote.test(problem))continue;
        const id="inventory:"+key;
        issues.set(id,{id,problem,outcome:"Pending"});
        known.add(key);
      }
    }
  }
  return [...issues.values()];
}

function serviceEventsByJob(jobs:Job[]) {
  if (!jobs.length) return new Map<string,ServiceEvent[]>();
  const eventsByJob = new Map<string,ServiceEvent[]>();
  const rows = staffDb().prepare(`
    SELECT job_id,payload FROM workspace_service_events
    WHERE job_id IN (SELECT value FROM json_each(?)) ORDER BY rowid
  `).all(JSON.stringify(jobs.map(job=>job.id))) as {job_id:string;payload:string}[];
  for (const {job_id,payload} of rows) {
    const events = eventsByJob.get(job_id) ?? [];
    events.push(JSON.parse(payload) as ServiceEvent);
    eventsByJob.set(job_id,events);
  }
  return eventsByJob;
}

export function pendingServiceIssues(jobs:Job[]) {
  const events=serviceEventsByJob(jobs);
  return new Map(jobs.map(job=>[job.id,serviceIssues(job,events.get(job.id) ?? []).filter(issue=>issue.outcome!=="Done")]));

}

export function serviceMoveIssueSuggestions(tokens:string[],location:string) {
  const laptops=staffDb().prepare(`
    SELECT token,status,remarks FROM inventory_units
    WHERE token IN (SELECT value FROM json_each(?)) AND location=?
      AND status IN ('On hand','Service','Inspection Pending','Pending QC','Unverified','Outside Service')
  `).all(JSON.stringify(tokens),location) as {token:string;status:string;remarks:string}[];
  if(!laptops.length)return [];
  const selected=new Set(laptops.map(laptop=>laptop.token));
  const jobs=listServiceJobs().filter(job=>job.kind==="Internal Service"&&job.status!=="Service Done"&&
    job.intake.location===location&&job.device.token&&selected.has(job.device.token));
  const current=pendingServiceIssues(jobs);
  const byToken=new Map(jobs.map(job=>[job.device.token,job]));
  const suggestions=new Map<string,{issue:string;tokens:string[]}>();
  for(const laptop of laptops){
    const job=byToken.get(laptop.token);
    const outside=laptop.status==="Outside Service"||location==="Other";
    const status=!outside&&(laptop.status==="Pending QC"||job?.status==="QC Pending")?"QC Pending":
      laptop.status==="Inspection Pending"?"Inspection Pending":"";
    const notes=job ? (current.get(job.id) ?? []).map(issue=>issue.problem)
      : [...pendingTransferIssues(laptop.token),...(laptop.status==="Service"?openServiceNotes(laptop.remarks):[])];
    for(const issue of [status,...notes].map(note=>outside?serviceDisplayNote({kind:"Internal Service",status:"Outside Service"},note):note)){
      const description=issue.trim();
      if(!description||description.length>1000||pendingInstallationNote.test(description)||chennaiOriginNote.test(description)||
        laptop.status==="On hand"&&qcPendingNote.test(description))continue;
      const key=description.toLowerCase();
      const entry=suggestions.get(key) ?? {issue:description,tokens:[]};
      if(!entry.tokens.includes(laptop.token))entry.tokens.push(laptop.token);
      suggestions.set(key,entry);
    }
  }
  return [...suggestions.values()];
}

function issueUpdates(form:FormData, current:ServiceIssue[], request:string, serviceDoneBy?:string): ServiceIssue[] {
  const ids = rows(form,"issueId",150);
  const problems = rows(form,"issueProblem",150);
  const outcomes = rows(form,"issueOutcome",150);
  const notes = rows(form,"issueNotes",150);
  const performers = rows(form,"issueWorkedBy",150);
  const existing = new Map(current.map((issue) => [issue.id,issue]));
  const unique = new Set<string>();
  return ids.map((id,index): ServiceIssue => {
    const outcome = issueOutcomes.find((entry) => entry === outcomes[index]);
    const saved = existing.get(id);
    const problem = saved?.problem ?? problems[index];
    const key = id || `${request}:${index}`;
    check((!id || saved) && !unique.has(key) && outcome && problem && problem.length <= 3000,"Enter a description and an outcome for each issue.");
    const unchanged=saved?.outcome===outcome&&saved?.notes===(notes[index]??"");
    const workedBy=performers[index] ?? (unchanged?saved?.workedBy:serviceDoneBy) ?? saved?.workedBy ?? serviceDoneBy ?? "";
    if (outcome === "Done" && (performers.length||serviceDoneBy)) check(workedBy.trim() && notes[index]?.trim(),"Enter who resolved the issue and what they did.");
    unique.add(key);
    return {id:key,problem,outcome,notes:notes[index] ?? "",workedBy};
  });
}

export function findPartSource(token:string) {
  const laptop = inventoryLaptop(token);
  if (!laptop || !["On hand","Service","Inspection Pending","Pending QC","Unverified","Scrap","Scrapped","For Circle"].includes(laptop.status)) return null;
  return {...inventoryDevice(laptop),scrap:["Scrap","Scrapped","For Circle"].includes(laptop.status)};
}

function changeLaptopParts(actor: Actor, job: Job, form: FormData, detail: Values): LaptopPartChange[] {
  const types = rows(form,"laptopPart");
  if (!types.length) return [];
  const custom = rows(form,"laptopPartName");
  const actions = rows(form,"laptopPartAction");
  const results = rows(form,"laptopPartAfter");
  const tokens = rows(form,"donorToken");
  const donorResults = rows(form,"donorAfter");
  const sources = rows(form,"partSource");
  const references = rows(form,"sourceReference");
  const db = staffDb();
  const recipient = inventoryLaptop(job.device.token!);
  check(recipient && transferLocation(recipient.location) === job.intake.location &&
    ["Service","Inspection Pending","Pending QC"].includes(recipient.status),"The service laptop’s inventory status or location changed.");
  const specifications = fieldsFor(recipient);
  const donors = new Map<string,{laptop:Laptop;fields:Values;id:string;openStatus?:string; scrap?:boolean;changes:LaptopPartChange[]}>();
  const seen = new Set<string>();
  const changes = types.map((type,index): LaptopPartChange => {
    const action = actions[index];
    const part = type === "Other" && custom[index] ? `Component: ${custom[index]}` : type;
    check(laptopPartTypes.some((name) => name === type) && (type !== "Other" || part !== "Other") && part.length <= 100 &&
      laptopPartActions.some((name) => name === action) && !seen.has(part.toLowerCase()),
      "Choose an action and list each laptop part once per service entry.");
    seen.add(part.toLowerCase());
    const after = results[index] || (action === "Removed" ? "Removed" : "");
    check(after && after.length <= 200,"Enter the resulting laptop configuration.");
    const change: LaptopPartChange = { part,action,before:specifications[part] || "",after };
    const token = tokens[index]?.toLowerCase() || "";
    check(action !== "Swapped" || token,"Enter the other laptop’s token for a swap.");
    check(!token || action !== "Removed","Use Added, Replaced or Swapped when taking a part from another laptop.");
    const scrap = sources[index] === "Scrap laptop";
    if (scrap) {
      check(action !== "Swapped" && action !== "Removed" && (token || references[index]),"Enter the scrap token or a reference for the source laptop.");
      change.scrap = true;
      if (references[index]) change.sourceReference = references[index];
    }
    if (token) {
      check(token !== recipient.token.toLowerCase(),"Choose a different laptop token.");
      let donor = donors.get(token);
      if (!donor) {
        const laptop = inventoryLaptop(token);
        check(laptop && (scrap ? ["Scrap","Scrapped","For Circle"] : ["On hand","Service","Inspection Pending","Pending QC","Unverified"]).includes(laptop.status),
          `Token ${token} is unavailable for parts service.`);
        check((scrap && !transferLocation(laptop.location)) || transferLocation(laptop.location) === job.intake.location,`Token ${laptop.token} must be at the same stock location.`);
        const open = db.prepare("SELECT id,status FROM workspace_service_jobs WHERE device_id=? AND kind='Internal Service' AND status NOT IN ('Service Done','Deleted')")
          .get(`token:${token}`) as {id:string;status:string} | undefined;
        donor = {laptop,fields:fieldsFor(laptop),id:open?.id ?? `SVC-${randomUUID().replaceAll("-","").slice(0,20).toUpperCase()}`,
          openStatus:open?.status,scrap,changes:[]};
        donors.set(token,donor);
      }
      check(Boolean(donor.scrap) === scrap,"Select the same source type for each use of a token.");
      check(!/^removed$/i.test(donor.fields[part] ?? ""),`Token ${donor.laptop.token} already has this part recorded as removed.`);
      const donorAfter = donorResults[index] || (scrap ? "Removed" : "");
      check(donorAfter && donorAfter.length <= 200,"Enter what is left in the other laptop, or enter Removed.");
      Object.assign(change,{
        donorToken:donor.laptop.token,donorModel:inventoryDevice(donor.laptop).model,donorBefore:donor.fields[part] || "",
        donorAfter,donorJob:scrap ? undefined : donor.id,
      });
      donor.changes.push({
        part,action:action === "Swapped" ? "Swapped" : "Transferred out",before:donor.fields[part] || "",after:donorAfter,
        donorToken:recipient.token,donorModel:inventoryDevice(recipient).model,donorBefore:change.before,donorAfter:after,donorJob:job.id,
      });
      donor.fields[part] = donorAfter;
    }
    specifications[part] = after;
    return change;
  });
  db.prepare("UPDATE inventory_units SET source_fields=?,updated_at=unixepoch() WHERE token=?")
    .run(JSON.stringify(specifications),recipient.token);
  for (const {laptop,fields,id,openStatus,scrap,changes:parts} of donors.values()) {
    if (scrap) {
      db.prepare("UPDATE inventory_units SET source_fields=?,updated_at=unixepoch() WHERE token=?")
        .run(JSON.stringify(fields),laptop.token);
      continue;
    }
    const work = `Component work with token ${recipient.token}: ${parts.map(({part,action}) => `${part} ${action.toLowerCase()}`).join(", ")}.`;
    const status = "Under Service";
    if (openStatus) {
      db.prepare("UPDATE workspace_service_jobs SET status=?,version=version+1 WHERE id=?").run(status,id);
    } else {
      db.prepare("INSERT INTO workspace_service_jobs VALUES(?,'Internal Service','Under Service',?,?,?,1,?)")
        .run(id,`token:${laptop.token.toLowerCase()}`,JSON.stringify(inventoryDevice(laptop)),
          JSON.stringify({ date:detail.date,location:job.intake.location,problem:work }),actor.id);
    }
    fields.Condition = "Service";
    const inventoryStatus = "Service";
    db.prepare("UPDATE inventory_units SET status=?,source_fields=?,updated_at=unixepoch() WHERE token=?")
      .run(inventoryStatus,JSON.stringify(fields),laptop.token);
    record(id,randomUUID(),actor,{action:"work",status,detail:{date:detail.date,technician:detail.technician,
      secondPerson:detail.secondPerson,work,reason:detail.reason},laptopParts:parts});

  }
  return changes;
}

function diagnosis(form: FormData): Issue[] {
  const problems = rows(form,"issue");
  const repairs = rows(form,"repair");
  const parts = rows(form,"partsNeeded");
  check(problems.length && problems.every(Boolean), "Enter every identified problem.");
  return problems.map((problem,index) => ({ problem,repair:repairs[index] ?? "",parts:parts[index] ?? "" }));
}

function components(form: FormData, customer: boolean): Component[] {
  const products = rows(form,"component");
  const actions = rows(form,"movement");
  const quantities = rows(form,"quantity");
  const notes = rows(form,"componentNotes");
  const inventory = new Map(quantityProducts().map((product) => [product.id,product]));
  return products.map((product,index) => {
    const action = actions[index];
    const quantity = Number(quantities[index]);
    const note = notes[index] ?? "";
    check(action && (componentActions as readonly string[]).includes(action) && Number.isInteger(quantity) && quantity > 0 && quantity <= 1000,
      "Select a movement and enter a valid quantity for each component.");
    const physicalStock = !customer || action === "Installed";
    check(customer ? [componentActions[0],componentActions[3],componentActions[4]].some((move) => move === action) : [componentActions[0],componentActions[1],componentActions[2]].some((move) => move === action),
      "Select a movement appropriate to this laptop’s ownership.");
    check(physicalStock ? inventory.has(product) : Boolean(product), "Identify each component and choose an inventory item for stock movements.");
    check(![componentActions[2],componentActions[4]].some((move) => move === action) || note,
      "Record the test result or customer retention authorization.");
    return { product,action,quantity,notes:note,name:physicalStock ? inventory.get(product)?.name : product };
  });
}

function qcComponentSpecs(job:Job,parts:Component[],detail:Values) {
  if (!parts.length) return;
  const inventory = new Map(quantityProducts().map(product=>[product.id,product]));
  const previous = currentInternalSpecs(job);
  const next = {...previous};
  const installed = new Map<string,number>();
  const removedParts = new Set<string>();
  const installedParts = new Set<string>();
  // Remove old parts first so a replacement can change the RAM generation.
  const movements = [...parts.filter(part=>part.action!=="Installed"),...parts.filter(part=>part.action==="Installed")];
  for (const movement of movements) {
    const product=inventory.get(movement.product);
    check(product && (product.category==="RAM" || product.category==="SSD"),"Choose a RAM or SSD inventory item for each QC movement.");
    const part=product.category;
    const specs=salePartSpecifications(product);
    const capacity=componentCapacity(specs.Capacity)*movement.quantity;
    const value=next[part] ?? "";
    const before=/^(?:no|removed|—)$/i.test(value.trim()) ? "" : value;
    const current=componentCapacity(before);
    const currentType=part==="RAM"?ramGeneration(before):"";
    const partType=part==="RAM"?ramGeneration(specs["RAM Type"]):"";
    const installing=movement.action==="Installed";
    check(capacity && laptopPartCompatible(part,specs),"Choose a laptop component with a recorded capacity.");
    check(knownComponentCapacity(before),`Verify the laptop’s current ${part} capacity before recording a movement.`);
    check(!currentType || !partType || currentType===partType || current===0,"The chosen RAM generation does not match the installed RAM.");
    check(installing || current>=capacity,`The removed ${part} exceeds the laptop’s installed capacity.`);
    if (installing) {
      check(!current||installedParts.has(part),`Remove the installed ${part} before adding its replacement.`);
      installedParts.add(part);
      const quantity=(installed.get(product.id) ?? 0)+movement.quantity;
      check((product.balances[job.intake.location] ?? 0)>=quantity,`Insufficient usable stock for ${product.id} at this location.`);
      installed.set(product.id,quantity);
    } else {
      removedParts.add(part);
    }
    next[part]=installedCapacity(current+(installing?capacity:-capacity),currentType || partType) || "None";
    detail[part]=next[part];
    detail["Previous "+part]=previous[part] ?? "";
  }
  for(const part of removedParts)check(installedParts.has(part),`Select the replacement ${part} to install.`);
}

function payments(form: FormData, location: string, refund = false, actor?:Actor): Payment[] {
  const accounts = new Map(salePaymentAccounts().filter((entry)=>accountAvailableTo(entry,location,actor)).map((entry) => [entry.id,entry]));
  const amounts = rows(form,"payAmount");
  const references = rows(form,"payReference");
  return rows(form,"account").map((value,index) => {
    const account = accounts.get(Number(value));
    const raw = amounts[index];
    check(account && raw && /^\d{1,8}(?:\.\d{1,2})?$/.test(raw) && paise(raw)>0,"Each payment needs a receiving account and a positive amount.");
    return { account:account.id,amount:paise(raw) * (refund ? -1 : 1),reference:references[index] ?? "",name:account.name,method:account.method };
  });
}

export function effectiveEvents(events: ServiceEvent[]) {
  const effective = new Map<string, ServiceEvent>();
  for (const event of events) {
    if (event.action !== "correct") {
      effective.set(event.id,event);
      continue;
    }
    const target = event.target && effective.get(event.target);
    if (target&&target.action!=="qc-reversed") effective.set(target.id,{ ...target,detail:{ ...target.detail,...event.changes },issues:event.issues ?? target.issues,issueUpdates:event.issueUpdates ?? target.issueUpdates,components:event.components ?? target.components,payments:event.payments ?? target.payments });
  }
  return [...effective.values()];
}

export function billAmount(detail:Values) {
  return paise(detail.parts) + paise(detail.labour) - paise(detail.discount) - paise(detail.coverage);
}

export function serviceTotals(events: ServiceEvent[]) {
  const effective = effectiveEvents(events);
  const bill = effective.filter((event) => event.action === "bill").at(-1);
  const total = bill ? billAmount(bill.detail) : 0;
  const paid = effective.reduce((sum,event) => sum + (event.payments ?? []).reduce((sub,payment) => sub + payment.amount,0),0);
  const cost = effective.reduce((sum,event) => sum + (event.action === "work" || event.action === "send" ? paise(event.detail.cost) : 0),0);
  return { bill,total,paid,balance:total-paid,cost };
}

function applyStock(location: string, request: string, next: Component[], previous: Component[] = []) {
  const deltas = new Map<string,{product:string;bucket:"usable"|"faulty";delta:number}>();
  for (const [list,sign] of [[next,1],[previous,-1]] as const) for (const item of list) {
    if (![componentActions[0],componentActions[1],componentActions[2]].some((action) => action === item.action)) continue;
    const bucket = item.action === componentActions[1] ? "faulty" : "usable";
    const key = JSON.stringify([item.product,bucket]);
    const delta = (deltas.get(key)?.delta ?? 0) + sign * item.quantity * (item.action === componentActions[0] ? -1 : 1);
    deltas.set(key,{ product:item.product,bucket,delta });
  }
  const inventory = new Map(quantityProducts().map((product) => [product.id,product]));
  const insert = staffDb().prepare("INSERT INTO workspace_service_stock VALUES(?,?,?,?,?)");
  for (const {product,bucket,delta} of deltas.values()) {
    if (!delta) continue;
    const item = inventory.get(product);
    const balance = (bucket === "faulty" ? item?.faulty : item?.balances)?.[location] ?? 0;
    check(item && balance + delta >= 0,`Insufficient ${bucket} stock for ${product} at this location.`);
    insert.run(request,product,location,bucket,delta);
  }
}

function authorize(actor: Actor, op: Operation | "correct") {
  if (actor.role === owner) return;
  check(canViewWorkspaceService(actor),"Workspace service access is required.");
  const configured=workspacePolicy(actor);
  if(configured) {
    const permission=op==="approve"?"Approve":op==="pay"||op==="deliver"||op==="qc"?"Confirm":"Edit";
    check(hasWorkspacePermission(actor,"Service & QC",permission),"Your account does not have permission for this action.");
    if(op==="correct")check(hasWorkspacePermission(actor,"Sensitive","Historical Transaction Corrections"),"Historical correction access is required.");
    if(op==="pay"||op==="bill")check(hasWorkspacePermission(actor,"Sensitive","Finance & Account Balances"),"Finance access is required.");
    return;
  }
  const restrictions: Record<string, (Operation | "correct")[]> = {
    "Accounts Staff": ["bill","pay"],
    "Service Technician": ["queue","inspect","start","wait","work","send","return","complete","qc"],
    "Warehouse Staff": ["queue","start","wait","send","return","ready","deliver"],
    "BLR Store Staff": ["queue","approve","ready","bill","pay","deliver"],
    "Chennai Store Staff": ["queue","approve","ready","bill","pay","deliver"],
  };
  check(op !== "correct" && (restrictions[actor.role]?.includes(op) ?? actor.role === "Inventory Manager"), "Your account does not have permission for this action.");
}

export function serviceReturnLocations(actor:Actor) {
  return transactionLocationsFor("service",[...serviceLocations]).filter(site=>
    transferLocation(site)!=="Other" && canUseLocation(actor,site));
}

function jobOperations(job:Job,events?:ServiceEvent[]) {
  const operations=allowedOperations(job.kind,job.status);
  if(job.kind!=="Internal Service"||job.status!=="QC Pending")return operations;
  const history=events??serviceJob(job.id)?.events??[];
  if(serviceIssues(job,history).some(issue=>issue.outcome!=="Done"&&!qcPendingNote.test(issue.problem)))operations.unshift("complete");
  return operations;
}

export function serviceOperations(actor: Actor, job: Job) {
  return jobOperations(job).filter((op) => {
    try { authorize(actor,op); return true; } catch { return false; }
  });
}

export function canCorrectService(actor:Actor) {
  try { authorize(actor,"correct"); return true; } catch { return false; }
}

export function canCompleteInventoryQC(actor:Actor,location:string) {
  try {
    authorize(actor,"qc");
    return serviceReturnLocations(actor).includes(location);
  } catch {
    return false;
  }
}

export function canFinishInventoryService(actor:Actor,location:string) {
  try {
    authorize(actor,"complete");
    return canCompleteInventoryQC(actor,location);
  } catch {
    return false;
  }
}

export function openInventoryServiceCompletion(actor:Actor,token:string) {
  return transact(()=>{
    const laptop=inventoryLaptop(token);
    const location=transferLocation(laptop?.location);
    check(laptop&&location&&canFinishInventoryService(actor,location),"This laptop is unavailable for service completion at your assigned locations.");
    const existing=initialize().prepare(`SELECT id FROM workspace_service_jobs WHERE device_id=?
      AND status NOT IN ('Delivered','Returned Without Repair','Deleted','Service Done')`).get(`token:${laptop.token.toLowerCase()}`);
    if(existing) {
      const saved=serviceJob(String(existing.id));
      check(saved?.job.kind==="Internal Service"&&serviceOperations(actor,saved.job).includes("complete"),"Finish the current service stage before completing this job.");
      return saved.job.id;
    }
    const fields=fieldsFor(laptop);
    const issues=tokenIssueEditor({token:laptop.token,remarks:laptop.remarks??"",fields,status:laptop.status,site:location},true).issues;
    check(["Service","Inspection Pending","Pending QC"].includes(laptop.status)||fields.Condition==="Service"&&laptop.status==="On hand",
      "Move the laptop to service before completing work.");
    check(issues.length,"Record the laptop's service issues before completing work.");
    return reportInventoryIssues(actor,laptop.token,location,issues,"service")!;
  });
}

export function openInventoryQC(actor:Actor,token:string) {
  return transact(()=>{
    const laptop=inventoryLaptop(token);
    const location=transferLocation(laptop?.location);
    check(laptop?.status==="Pending QC"&&location&&canCompleteInventoryQC(actor,location),
      "This laptop is unavailable for QC at your assigned locations.");
    const db=initialize();
    const existing=db.prepare(`SELECT id,kind,status FROM workspace_service_jobs WHERE device_id=?
      AND status NOT IN ('Delivered','Returned Without Repair','Deleted')
      AND NOT(kind='Internal Service' AND status='Service Done')`).get(`token:${laptop.token.toLowerCase()}`);
    if(existing) {
      check(existing.kind==="Internal Service"&&existing.status==="QC Pending","Finish the laptop’s current service stage before recording QC.");
      return String(existing.id);
    }
    return createPendingQCJob(actor,laptop,{date:dateToday(),location});
  });
}

export function changeService(actor: Actor, jobId: string, operation: Operation | "correct", form: FormData) {
  const request = text(form,"request");
  check(uuid.test(request), "Refresh the job and try again.");
  authorize(actor,operation);
  return transact(() => {
    const db = initialize();
    const saved = serviceJob(jobId);
    check(saved,"Service job not found.");
    const { job,events } = saved;
    check(job.status !== "Deleted","This job was deleted.");
    check(canUseLocation(actor,job.intake.location),"This service location is outside your assigned locations.");
    const duplicate = db.prepare("SELECT job_id,actor_id FROM workspace_service_events WHERE id=?").get(request);
    if (duplicate) {
      check(duplicate.job_id === jobId && duplicate.actor_id === actor.id, "Refresh the job and try again.");
      return;
    }
    check(text(form,"version") === String(job.version), "This job changed. Reload it before saving.");
    const customer = job.kind !== "Internal Service";
    let status = job.status;
    if (operation === "correct") {
      correctEvent(actor,job,events,request,form);
    } else {
      check(jobOperations(job,events).includes(operation), "This action is unavailable at the current stage.");
      const detail = values(form,stageFields(operation,customer));
      const previous = effectiveEvents(events);
      const latest = (name: Operation) => previous.findLast((event) => event.action === name);
      const totals = serviceTotals(events);
      if (customer && detail.date) check(detail.date >= job.intake.date, "The date cannot precede receiving.");
      let issues: Issue[] | undefined;
      let parts: Component[] | undefined;
      let laptopParts: LaptopPartChange[] | undefined;
      let outcomes = !customer && (operation === "work" || operation === "complete") ? issueUpdates(form,serviceIssues(job,events),request,detail.completedBy||detail.technician) : undefined;
      if(outcomes?.length&&!detail.work)detail.work=outcomes.map(issue=>issue.notes).filter(Boolean).join(" · ");
      let inlineQC: Values | undefined;
      let paid: Payment[] | undefined;
      let receivingLocation:string|undefined;
      switch (operation) {
        case "queue":
          status = "Inspection Pending";
          break;
        case "inspect":
          if (!customer && saleTableExists("workspace_inspection_tasks")) db.prepare("UPDATE workspace_inspection_tasks SET status='Completed' WHERE token=?").run(job.device.token!);
          issues = diagnosis(form);
          check(!detail.expected || detail.expected >= detail.date, "Expected completion cannot precede inspection.");
          status = customer ? "Awaiting Approval" : "Under Service";
          break;
        case "approve": {
          const estimate = latest("inspect");
          const amount = paise(detail.amount);
          check(estimate && detail.date >= estimate.detail.date, "Approval cannot precede the estimate.");
          check(amount <= paise(estimate.detail.charge), "Approved amount exceeds the current estimate.");
          if (detail.decision === "Approved") check(amount === paise(estimate.detail.charge), "Full approval must match the estimate total.");
          if (detail.decision === "Partially Approved") {
            detail.scope = text(form,"scope");
            check(detail.scope && amount < paise(estimate.detail.charge),"Record the approved work and a partial amount.");
          }
          if (detail.decision === "Rejected" || detail.decision === "Awaiting Approval") check(amount === 0,"Clear the approved amount for this decision.");
          status = detail.decision === "Partially Approved" ? "Approved" : detail.decision;
          break;
        }
        case "start":
          status = "Under Service";
          break;
        case "wait":
          status = "Waiting for Parts";
          break;
        case "work":
          check(!customer || latest("approve")?.detail.decision !== "Partially Approved" || text(form,"withinScope") === "yes", "Confirm that this work falls within the approved scope.");
          parts = components(form,customer);
          if (!customer) {
            laptopParts = changeLaptopParts(actor,job,form,detail);
            if (laptopParts.length || outcomes?.length) detail.work ||= laptopParts.length ? laptopParts.map(({part,action}) => `${part} ${action.toLowerCase()}`).join(", ") :
              outcomes?.map(({problem,outcome}) => `${problem} · ${outcome}`).join("; ") ?? "";
            if (status === "Received" || status === "Inspection Pending") status = "Under Service";
          }
          break;
        case "send":
          status = "Outside Service";
          break;
        case "return":
          check(detail.date >= (latest("send")?.detail.date ?? job.intake.date), "Return date cannot precede the outside dispatch.");
          status = "Under Service";
          if (!customer && transferLocation(job.intake.location)==="Other") {
            const laptop = inventoryLaptop(job.device.token!);
            check(laptop?.status==="Outside Service" && transferLocation(laptop.location)==="Other","The laptop’s outside custody changed.");
            receivingLocation = text(form,"returnLocation");
            check(serviceReturnLocations(actor).includes(receivingLocation),"Select a receiving location for the returned laptop.");
            detail.returnLocation = receivingLocation;
            db.prepare("UPDATE workspace_service_jobs SET intake=? WHERE id=?")
              .run(JSON.stringify({...job.intake,location:receivingLocation}),jobId);
            if (job.intake.stockReceipt) status = "QC Pending";
          }
          break;
        case "complete":
          if (!customer) {
            const updated = new Map(outcomes?.map((issue) => [issue.id,issue]));
            const current = serviceIssues(job,events);
            if (current.length || outcomes?.length) {
              check([...current.map((issue) => updated.get(issue.id) ?? issue),...(outcomes ?? [])].every((issue) => issue.outcome === "Done"),
                "Save partial work under Record service. Mark every issue Done before sending the laptop to QC.");
            }
            const lastWork = previous.filter((event) => event.action === "work").map((event) => event.detail.date).sort().at(-1);
            check(!lastWork || detail.date >= lastWork,"Completion cannot precede recorded service work.");
            if(form.get("completeWithQC")==="yes"){
              authorize(actor,"qc");
              const laptop=job.device.token?inventoryLaptop(job.device.token):undefined;
              const location=transferLocation(laptop?.location);
              check(location&&location!=="Other"&&location===transferLocation(job.intake.location),
                "Receive the laptop back at a company location before recording QC.");
              check(detail.date>=job.intake.date&&detail.date>=(latest("return")?.detail.date??""),"QC cannot precede receiving or return.");
              const installation=form.get("osInstalled");
              check(installation==="yes"||installation==="no","Select the OS Installation status.");
              check(!job.intake.stockReceipt||installation==="yes","Mark OS Installation as Done before passing QC.");
              inlineQC={date:detail.date,inspector:detail.completedBy,result:"Pass","OS Installation":installation==="yes"?"Done":"Pending",
                ...values(form,serviceQcFields(job).filter(field=>field.name==="condition"||field.name==="serial"))};
              check(inlineQC.condition,"Select the condition before passing QC.");
              for(const item of configuredQC("Laptop")){
                const checked=form.get("check:"+item.id)==="yes";
                check(!item.required||checked,`Complete the required QC check: ${item.label}.`);
                inlineQC["QC · "+item.label]=checked?"Passed":"Not checked";
              }
            }
            parts = components(form,false);
            laptopParts = changeLaptopParts(actor,job,form,detail);
            Object.assign(detail,values(form,internalSpecFields));
            for (const change of laptopParts) {
              if (internalSpecFields.some(({name}) => name === change.part)) detail[change.part] = change.after;
            }
          }
          status = inlineQC ? "Service Done" : "QC Pending";
          if(inlineQC){
            for(const {name} of internalSpecFields)if(detail[name])inlineQC[name]=detail[name];
            updateInternal(job.device.token!,"On hand",inlineQC);
          }
          break;
        case "qc":
          if (!customer) {
            const laptop = inventoryLaptop(job.device.token!);
            const location = transferLocation(laptop?.location);
            check(location && location!=="Other" && location===transferLocation(job.intake.location),
              "Receive the laptop back at a company location before recording QC.");
            const returned = latest("return");
            check(!returned?.detail.returnLocation || detail.date>=returned.detail.date,"QC cannot precede the return.");
          }
          for(const item of configuredQC("Laptop")) {
            const checked=form.get("check:"+item.id)==="yes";
            check(detail.result!=="Pass"||!item.required||checked,`Complete the required QC check: ${item.label}.`);
            detail["QC · "+item.label]=checked?"Passed":"Not checked";
          }
          check(!job.intake.stockReceipt || detail.date >= job.intake.date,"QC cannot precede receiving.");
          check(detail.date >= (latest("complete")?.detail.date ?? (customer ? job.intake.date : "")), "QC cannot precede completion.");
          status = detail.result === "Pass" ? "Service Done" : "Under Service";
          const installationStatus = form.get("osInstalled");
          if (!customer && (installationStatus==="yes" || installationStatus==="no")) {
            detail["OS Installation"] = installationStatus==="yes" ? "Done" : "Pending";
          }
          if (!customer && job.intake.stockReceipt) {
            const installation = serviceIssues(job,events).find(issue=>issue.id==="reported");
            if (installation?.outcome!=="Done") {
              const installed = installationStatus==="yes";
              check(detail.result!=="Pass" || installed,"Mark OS Installation as Done before passing QC.");
              if (detail.result==="Pass" && installed && installation) outcomes=[{...installation,outcome:"Done",workedBy:detail.inspector}];
            }
          }
          if (!customer) {
            parts=components(form,false);
            qcComponentSpecs(job,parts,detail);
            if (detail.result === "Pass") {
              Object.assign(detail,values(form,serviceQcFields(job).filter(field=>field.name!=="RAM"&&field.name!=="SSD")));
              check(detail.condition,"Select the condition before passing QC.");
              updateInternal(job.device.token!,"On hand",detail);
            }
          }
          break;
        case "ready":
          status = "Ready for Collection";
          break;
        case "bill": {
          const total = billAmount(detail);
          const approval = latest("approve");
          check(total >= totals.paid,"The bill cannot be negative or lower than recorded payments.");
          check(approval && total <= paise(approval.detail.amount),"The bill exceeds the latest customer approval. Record an updated estimate and approval before completing service.");
          break;
        }
        case "pay":
          const refund = status === "Rejected";
          paid = payments(form,job.intake.location,refund,actor);
          const amount = paid.reduce((sum,payment) => sum + payment.amount,0);
          check(totals.bill && paid.length && (refund ? -amount <= totals.paid : amount <= totals.balance),
            refund ? "Refunds cannot exceed the amount received." : "Enter payments within the outstanding balance of a saved bill.");
          if (refund) detail.refund = "Yes";
          break;
        case "deliver":
          check(status === "Rejected" || totals.bill,"Save the customer bill before delivery.");
          check(status === "Rejected" || totals.total <= paise(latest("approve")?.detail.amount ?? ""), "Update the bill to match the approved amount before delivery.");
          check(status !== "Rejected" || totals.paid === 0,"Correct or reconcile the customer's advance before returning without repair.");
          detail.paymentStatus = totals.balance > 0 ? "Balance due" : totals.total ? "Paid" : "No amount due";
          status = status === "Rejected" ? "Returned Without Repair" : "Delivered";
          break;
      }
      if (!customer && status !== job.status && status !== "Service Done") {
        const inventoryStatus = status === "Inspection Pending" ? status : status === "QC Pending" ? "Pending QC" : status === "Outside Service" ? status : "Service";
        updateInternal(job.device.token!,inventoryStatus,operation==="qc"?detail:undefined,receivingLocation);
      }
      record(jobId,request,actor,{ action:operation,status:inlineQC?"QC Pending":status,detail,issues,issueUpdates:outcomes,components:parts,laptopParts,payments:paid });
      if(inlineQC)record(jobId,randomUUID(),actor,{action:"qc",status,detail:inlineQC,completionId:request});
      if (parts?.length) applyStock(job.intake.location,request,parts);
    }
    db.prepare("UPDATE workspace_service_jobs SET version=version+1,status=? WHERE id=?").run(status,jobId);
  });
}

function correctEvent(actor: Actor, job: Job, events: ServiceEvent[], request: string, form: FormData) {
  const target = effectiveEvents(events).find((event) => event.id === text(form,"target")&&event.action!=="qc-reversed");
  const reason = text(form,"correctionReason");
  check(target && target.action!=="move" && reason,"Select an editable entry and give a reason for the correction.");
  const customer = job.kind !== "Internal Service";
  const changes = values(form,correctionFields(target.action,customer));
  const externalDetails = target.action === "receive" && job.kind === "External Customer Service" ? values(form,externalFields) : undefined;
  if (externalDetails) {
    externalDetails.phone = externalDetails.phone.replace(/\D/g,"");
    check(externalDetails.phone.length >= 7,"Enter a valid customer contact number.");
  }
  if (target.action === "receive" && changes.location && changes.location !== job.intake.location) {
    check(!events.some((event) => event.components?.length || event.payments?.length),"Receiving location cannot change after stock or payment activity.");
  }
  const correctedOutcomes = !customer && (target.action === "work" || target.action === "complete") && form.has("issueId")
    ? issueUpdates(form,target.issueUpdates ?? [],request) : undefined;
  if (correctedOutcomes?.length) {
    check(correctedOutcomes.every((entry) => target.issueUpdates?.some((previous) => previous.id === entry.id)),
      "Add new issues through Record service.");
    check(job.status !== "Service Done" && job.status !== "QC Pending" ||
      correctedOutcomes.every((entry) => entry.outcome === "Done" || target.issueUpdates?.find((old) => old.id === entry.id)?.outcome === entry.outcome),
      "Keep recorded resolutions while the laptop is in QC or has cleared QC.");
  }
  if (target.action === "inspect") check(!changes.expected || changes.expected >= target.detail.date,"Expected completion cannot precede inspection.");
  if (target.action === "bill") {
    const effective = effectiveEvents(events);
    const billIndex = effective.findIndex((event) => event.id === target.id);
    const approval = effective.slice(0,billIndex).findLast((event) => event.action === "approve");
    const total = billAmount(changes);
    const paid = serviceTotals(events).paid;
    const latestBill = effective.findLast((event) => event.action === "bill")?.id === target.id;
    check(total >= (latestBill ? paid : 0) && total <= paise(approval?.detail.amount ?? ""), "The corrected bill must cover recorded payments and stay within the approved amount.");
  }
  const replacementIssues = target.action === "inspect" && text(form,"replace") === "yes" ? diagnosis(form) : undefined;
  let replacementComponents: Component[] | undefined;
  let replacementPayments: Payment[] | undefined;
  if (target.action === "work" && text(form,"replace") === "yes") replacementComponents = components(form,customer);
  if (target.action === "pay" && text(form,"replace") === "yes") {
    replacementPayments = payments(form,job.intake.location,target.detail.refund === "Yes",actor);
    const totals = serviceTotals(events);
    const old = (target.payments ?? []).reduce((sum,payment) => sum + payment.amount,0);
    const next = replacementPayments.reduce((sum,payment) => sum + payment.amount,0);
    check(next <= totals.balance + old && totals.paid - old + next >= 0,"Corrected payments fall outside the bill total.");
  }
  record(job.id,request,actor,{
    action:"correct",status:job.status,detail:{ reason,...externalDetails },target:target.id,changes,issueUpdates:correctedOutcomes,
    issues:replacementIssues,components:replacementComponents,payments:replacementPayments,
  });
  if (target.action === "receive" && changes.date) {
    check(events.every((event) => event.action === "receive" || !event.detail.date || event.detail.date >= changes.date),
      "Receiving date cannot be after activity recorded on this job.");
  }
  if (target.action === "receive") staffDb().prepare("UPDATE workspace_service_jobs SET intake=? WHERE id=?")
    .run(JSON.stringify({...job.intake,...changes}),job.id);
  if (externalDetails) staffDb().prepare("UPDATE workspace_service_jobs SET device=? WHERE id=?")
    .run(JSON.stringify({...job.device,...externalDetails}),job.id);
  if (replacementComponents) applyStock(job.intake.location,request,replacementComponents,target.components);
}

export function deleteServiceJob(actor:Actor,id:string,form:FormData) {
  check(actor.role === owner,"Owner access is required to delete a service job.");
  const reason = text(form,"reason",500);
  check(reason,"Enter a reason for deleting this record.");
  return transact(() => {
    const deletions = permanentDeletionScope("service-job");
    if (deletions.has(id)) return;
    const saved = serviceJob(id);
    check(saved,"Service job not found.");
    const {job,events} = saved;
    if (job.status === "Deleted") return;
    check(text(form,"version") === String(job.version),"This job changed. Reload it before deleting.");
    const qc=effectiveEvents(events).findLast(event=>event.action==="qc");
    if(job.kind==="Internal Service"&&job.status==="Service Done"&&qc?.detail.result==="Pass"){
      const unit=job.device.token?inventoryLaptop(job.device.token):undefined;
      const recordedAt=Math.floor(qc.at/1000);
      check(unit?.status==="On hand"&&transferLocation(unit.location)===transferLocation(job.intake.location)&&
        Number(unit.updated_at)>=recordedAt-1&&Number(unit.updated_at)<=recordedAt,
        "The laptop changed after QC. Review its current inventory record before reversing QC.");
      const db=staffDb();
      const original=events.find(event=>event.id===qc.id)!;
      const reversed:ServiceEvent={...original,action:"qc-reversed",status:"QC Pending",
        detail:{...original.detail,reversalReason:reason},issueUpdates:undefined};
      db.prepare("UPDATE workspace_service_events SET payload=? WHERE id=? AND job_id=?").run(JSON.stringify(reversed),qc.id,id);
      updateInternal(unit.token,"Pending QC");
      db.prepare("UPDATE workspace_service_jobs SET status='QC Pending',version=version+1 WHERE id=?").run(id);
      administrativeAudit(actor.id,"Service & QC","Reverse QC completion",id,
        {status:"Service Done",qc,condition:fieldsFor(unit).Condition},{status:"QC Pending",condition:"Service"},reason);
      return "qc" as const;
    }
    check(!job.intake.stockReceipt || job.status==="Service Done","Complete this Stock IN service job or delete its receipt before service work begins.");
    check(!saleTableExists("workspace_component_moves") || !staffDb().prepare(
      "SELECT 1 FROM workspace_component_moves WHERE state='posted' AND json_extract(input,'$.job')=?"
    ).get(id),"Reverse the linked component movements before deleting this service job.");
    const internal = job.kind === "Internal Service";
    const closed = internal ? job.status === "Service Done" : ["Delivered","Returned Without Repair"].includes(job.status);
    const db = staffDb();
    check(!events.some((event) => event.laptopParts?.length || event.action==="qc"&&event.components?.length) && !db.prepare(`
      SELECT 1 FROM workspace_service_stock s JOIN workspace_service_events e ON e.id=s.event_id WHERE e.job_id=?
    `).get(id),"This service job has linked parts or stock activity. Resolve those changes before deleting.");
    if (!closed) {
      check(!events.some((event) => event.components?.length || event.laptopParts?.length || event.payments?.length || event.action === "bill" || event.action === "send"),
        "Close this job before deleting it. It has parts, billing, or custody activity.");
      if (internal && job.device.token) {
        const unit = inventoryLaptop(job.device.token);
        check(unit && transferLocation(unit.location) === job.intake.location && ["Service","Inspection Pending","Pending QC"].includes(unit.status),
          "The laptop’s inventory status or location changed.");
        const condition = job.device.condition;
        const before = job.device.inventoryStatus || (["Excellent","Good","Fair"].includes(condition ?? "") ? "On hand" : "Service");
        const fields = fieldsFor(unit);
        if (condition) fields.Condition = condition;
        else delete fields.Condition;
        staffDb().prepare("UPDATE inventory_units SET status=?,source_fields=?,updated_at=unixepoch() WHERE token=?")
          .run(before,JSON.stringify(fields),unit.token);
      }
    }
    deletions.save(id);
    db.prepare("DELETE FROM workspace_service_photos WHERE job_id=?").run(id);
    db.prepare("DELETE FROM workspace_service_events WHERE job_id=?").run(id);
    db.prepare("DELETE FROM workspace_service_jobs WHERE id=?").run(id);
  });
}
