import { accountAvailableTo,assignDocumentReference,masterRows,canUseLocation,canViewWorkspaceService,configuredQC,hasWorkspacePermission,rolePolicy,transactionLocationsFor } from "./workspace-policy.mjs";
import { randomUUID } from "node:crypto";
import { permanentDeletionScope, staffDb, transact } from "./staff-db.mjs";
import { quantityProducts } from "./quantity-receipts.mjs";
import { salePaymentAccounts, saleTableExists } from "./workspace-sales.mjs";
import { transferIssues, transferLocation } from "./stock-transfers.mjs";
import {
  allowedOperations, componentActions, correctionFields, custodyFields, dateToday, externalFields, intakeFields, internalIntakeFields, serviceQcFields, stockInServiceTask, internalSpecFields, issueOutcomes, laptopPartActions, laptopPartTypes, serviceLocations, stageFields,
  type Component, type Device, type Field, type Issue, type Job, type LaptopPartChange, type Operation, type Payment, type Photo, type ServiceEvent, type ServiceIssue, type ServiceType, type Values,
} from "./service-workflow";

const owner = "Owner / Super Admin";
export const serviceRoles = [owner, "Inventory Manager", "Warehouse Staff", "Service Technician", "BLR Store Staff", "Chennai Store Staff", "Accounts Staff"];
type Actor = { id: number; name: string; role: string; roleId?:string; locationId?:string };
type Laptop = { token: string; serial: string; status: string; location: string | null; source_fields: string | null };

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

export function serviceJob(id: string) {
  const db = initialize();
  const row = db.prepare("SELECT * FROM workspace_service_jobs WHERE id=?").get(id) as JobRow | undefined;
  if (!row) return null;
  const events = (db.prepare("SELECT payload FROM workspace_service_events WHERE job_id=? ORDER BY rowid").all(id) as {payload: string}[]).map(({ payload }) => JSON.parse(payload) as ServiceEvent);
  return { job: parseJob(row), events, photos: db.prepare("SELECT id,name FROM workspace_service_photos WHERE job_id=? ORDER BY rowid").all(id) as Photo[] };
}

export const serviceStockIssueFilters = [
  {key:"motherboard",label:"Motherboard (MB) issue",pattern:/\b(?:mother\s*board|main\s*board|m\s*\.\s*b|mb)\b/i},
  {key:"parts",label:"Parts repair issue",pattern:/\b(?:parts?|keyboard|battery|hinge|touchpad|trackpad|speaker|camera|display|screen|fan|charger|charging port)\b/i},
  {key:"sundharam",label:"With Sundharam",pattern:/\bsundh?aram\b/i},
  {key:"paint",label:"Paint",pattern:/\b(?:paint(?:ed|ing)?|repaint(?:ed|ing)?)\b/i},
  {key:"manju",label:"With Manju",pattern:/\bmanju\b/i},
  {key:"other",label:"Other issues"},
  {key:"unrecorded",label:"No issue recorded"},
] as const;

export function serviceStockIssueKeys(value:string|undefined,outside:boolean) {
  if(!value?.trim())return ["unrecorded"];
  const matches=serviceStockIssueFilters.flatMap((issue)=>"pattern" in issue&&issue.pattern.test(value) && (outside || (issue.key!=="manju" && issue.key!=="sundharam")) ? [issue.key] : []);
  return matches.length?matches:["other"];
}

export function matchesServiceStockIssue(notes:Map<string,string>|undefined,unit:{token:string;site:string;status:string|null},key:string|undefined) {
  return !notes||!serviceStockIssueFilters.some((issue)=>issue.key===key)||serviceStockIssueKeys(notes.get(unit.token),unit.site==="Other" || unit.status==="Outside Service").some((issue)=>issue===key);
}

export function serviceDisplayNote(job:Pick<Job,"kind"|"status">,value:string|undefined) {
  if (job.kind!=="Internal Service" || job.status!=="Outside Service") return value || "";
  return (value || "").split(/\s*(?:\||·|\n)\s*/).filter(note=>
    !/^(?:os installation|qc|pending qc)(?:\s*[-–—:]?\s*(?:pending|done|completed))?$/i.test(note.trim())).join(" · ");
}

function openServiceNotes(value:string|undefined) {
  return (value || "").split(/\s*(?:\||·|\n|,)\s*/).map(note=>note.trim()).filter(note=>note &&
    !/^return(?:ed)? from\b/i.test(note) &&
    !/^(?:(?:no (?:re)?paint|(?:re)?paint(?:ing|ed)?\s+(?:done|completed|finished)|(?:done|completed) (?:re)?paint(?:ing|ed)?))$/i.test(note));
}

export function serviceStockNotes(units:readonly {token:string;remarks:string}[]) {
  const notes=new Map(units.map(({token,remarks})=>[token,openServiceNotes(remarks).join(" · ")]));
  if(!notes.size)return notes;
  const remaining=new Set(notes.keys());
  for(const job of listServiceJobs()) {
    const token=job.device.token;
    if(job.kind!=="Internal Service"||job.status==="Service Done"||!token||!remaining.delete(token))continue;
    const record=serviceJob(job.id);
    const issues=record?serviceIssues(record.job,record.events).filter(({outcome})=>outcome!=="Done").map(({problem})=>problem):[];
    const issueNotes=[...issues.map(value=>serviceDisplayNote(job,value)),...openServiceNotes(serviceDisplayNote(job,job.latestService?.remaining)),...openServiceNotes(serviceDisplayNote(job,job.intake.remarks)),...openServiceNotes(serviceDisplayNote(job,notes.get(token)))];
    const distinct=new Map(issueNotes.flatMap((value)=>{
      const text=value?.trim();
      return text?[[text.toLowerCase(),text] as const]:[];
    }));
    notes.set(token,[...distinct.values()].join(" · "));
  }
  return notes;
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
    const rows = db.prepare(`
      SELECT token,serial,status,location,source_fields FROM inventory_units
      WHERE status IN ('On hand','Service','Inspection Pending','Pending QC','Unverified')
      AND ${exact ? "token=?" : "instr(lower(token),lower(?))>0"}
      ORDER BY token=? DESC,token LIMIT 25
    `).all(search,search) as Laptop[];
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
  const db = initialize();
  const laptop = inventoryLaptop(token);
  check(laptop && laptop.status==="Pending QC" && laptop.location===location,"The received laptop is unavailable for QC.");
  const id = "SVC-"+randomUUID().replaceAll("-","").slice(0,20).toUpperCase();
  const intake = {date,location,remarks,problem:stockInServiceTask,stockReceipt:receipt};
  db.prepare("INSERT INTO workspace_service_jobs VALUES(?,'Internal Service','QC Pending',?,?,?,1,?)")
    .run(id,`token:${token.toLowerCase()}`,JSON.stringify(inventoryDevice(laptop)),JSON.stringify(intake),actor.id);
  assignDocumentReference("service",id,"SVC");
  record(id,randomUUID(),actor,{action:"receive",status:"QC Pending",detail:intake});
}

export function pendingTransferIssues(token:string): string[] {
  if (!saleTableExists("workspace_transfer_service")) return [];
  const row = staffDb().prepare(`
    SELECT t.dispatch FROM workspace_transfer_service s
    JOIN workspace_transfers t ON t.id=s.transfer_id
    WHERE s.token=? AND s.status='Service' AND t.status='Received'
  `).get(token);
  return row ? transferIssues(JSON.parse(String(row.dispatch))) : [];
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
          "Mark this laptop for service using Service Move or Service Stock Move before opening a job.");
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

function updateInternal(token: string, status: string, detail?: Values, receivingLocation?:string) {
  const db = staffDb();
  const laptop = db.prepare("SELECT token,serial,status,location,source_fields FROM inventory_units WHERE token=?").get(token) as Laptop | undefined;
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
  db.prepare("UPDATE inventory_units SET status=?,serial=?,source_fields=?,location=?,updated_at=unixepoch() WHERE token=?")
    .run(status,serial,JSON.stringify(fields),receivingLocation ?? laptop.location,token);
  if (status === "On hand" && saleTableExists("workspace_inspection_tasks")) {
    db.prepare("UPDATE workspace_inspection_tasks SET status='Completed' WHERE token=?").run(token);
  }
  if (status === "On hand" && saleTableExists("workspace_transfer_service")) {
    db.prepare("UPDATE workspace_transfer_service SET status='Returned',updated_at=unixepoch() WHERE token=?").run(token);
  }
}

function inventoryLaptop(token:string) {
  return staffDb().prepare("SELECT token,serial,status,location,source_fields FROM inventory_units WHERE token=?").get(token) as Laptop | undefined;
}

export function currentInternalSpecs(job: Job): Values {
  if (job.kind !== "Internal Service" || !job.device.token) return {};
  const laptop = inventoryLaptop(job.device.token);
  if (!laptop) return {};
  return fieldsFor(laptop);
}

function rows(form: FormData, name: string, max = 30) {
  const list = form.getAll(name);
  check(list.length <= max && list.every((value) => typeof value === "string" && value.length <= 3000), "Check the submitted rows.");
  return (list as string[]).map((value) => value.trim());
}

export function serviceIssues(job:Job, events:ServiceEvent[]): ServiceIssue[] {
  const issues = new Map<string,ServiceIssue>();
  const reported = job.intake.stockReceipt ? stockInServiceTask : job.intake.problem;
  if (reported) issues.set("reported",{id:"reported",problem:reported,outcome:"Pending"});
  for (const event of effectiveEvents(events)) {
    for (const [index,entry] of (event.issues ?? []).entries()) {
      const duplicate = [...issues.values()].some((issue) => issue.problem.trim().toLowerCase() === entry.problem.trim().toLowerCase());
      if (!duplicate) {
        const id = `${event.id}:${index}`;
        issues.set(id,{id,problem:entry.problem,outcome:"Pending"});
      }
    }
    for (const update of event.issueUpdates ?? []) issues.set(update.id,{...update,problem:issues.get(update.id)?.problem ?? update.problem});
  }
  return [...issues.values()];
}

export function pendingServiceIssues(jobs:Job[]) {
  if (!jobs.length) return new Map<string,ServiceIssue[]>();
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
  return new Map(jobs.map(job=>[job.id,serviceIssues(job,eventsByJob.get(job.id) ?? []).filter(issue=>issue.outcome!=="Done")]));
}

function issueUpdates(form:FormData, current:ServiceIssue[], request:string): ServiceIssue[] {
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
    const workedBy = performers[index] ?? saved?.workedBy ?? "";
    if (outcome === "Done" && performers.length) check(workedBy.trim() && notes[index]?.trim(),"Enter who resolved the issue and what they did.");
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
    ["Service","Inspection Pending"].includes(recipient.status),"The service laptop’s inventory status or location changed.");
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
    if (target) effective.set(target.id,{ ...target,detail:{ ...target.detail,...event.changes },issues:event.issues ?? target.issues,issueUpdates:event.issueUpdates ?? target.issueUpdates,components:event.components ?? target.components,payments:event.payments ?? target.payments });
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
  const configured=actor.roleId?rolePolicy(actor.roleId):undefined;
  if(configured) {
    const permission=op==="approve"?"Approve":op==="pay"||op==="deliver"||op==="qc"?"Confirm":"Edit";
    check(hasWorkspacePermission(actor,"Service & QC",permission),"Your role cannot perform this action.");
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
  check(op !== "correct" && (restrictions[actor.role]?.includes(op) ?? actor.role === "Inventory Manager"), "Your role cannot perform this action.");
}

export function serviceReturnLocations(actor:Actor) {
  return transactionLocationsFor("service",[...serviceLocations]).filter(site=>
    transferLocation(site)!=="Other" && canUseLocation(actor,site));
}

export function serviceOperations(actor: Actor, job: Job) {
  return allowedOperations(job.kind,job.status).filter((op) => {
    try { authorize(actor,op); return true; } catch { return false; }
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
      check(allowedOperations(job.kind,status).includes(operation), "This action is unavailable at the current stage.");
      const detail = values(form,stageFields(operation,customer));
      const previous = effectiveEvents(events);
      const latest = (name: Operation) => previous.findLast((event) => event.action === name);
      const totals = serviceTotals(events);
      if (customer && detail.date) check(detail.date >= job.intake.date, "The date cannot precede receiving.");
      let issues: Issue[] | undefined;
      let parts: Component[] | undefined;
      let laptopParts: LaptopPartChange[] | undefined;
      let outcomes = !customer && (operation === "work" || operation === "complete") ? issueUpdates(form,serviceIssues(job,events),request) : undefined;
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
            if (outcomes?.length || events.some((event) => event.issueUpdates?.length)) {
              check([...current.map((issue) => updated.get(issue.id) ?? issue),...(outcomes ?? [])].every((issue) => issue.outcome === "Done"),
                "Save partial work under Record service. Mark every issue Done before sending the laptop to QC.");
            }
            const lastWork = previous.filter((event) => event.action === "work").map((event) => event.detail.date).sort().at(-1);
            check(!lastWork || detail.date >= lastWork,"Completion cannot precede recorded service work.");
            parts = components(form,false);
            laptopParts = changeLaptopParts(actor,job,form,detail);
            Object.assign(detail,values(form,internalSpecFields));
            for (const change of laptopParts) {
              if (internalSpecFields.some(({name}) => name === change.part)) detail[change.part] = change.after;
            }
          }
          status = "QC Pending";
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
          if (!customer && job.intake.stockReceipt) {
            const installation = serviceIssues(job,events).find(issue=>issue.id==="reported");
            if (installation && installation.outcome!=="Done") {
              const installed = form.get("osInstalled")==="yes";
              check(detail.result!=="Pass" || installed,"Mark OS Installation as Done before passing QC.");
              if (installed) outcomes=[{...installation,outcome:"Done",workedBy:detail.inspector}];
            }
          }
          if (!customer && detail.result === "Pass") {
            Object.assign(detail,values(form,serviceQcFields(job)));
            check(detail.condition,"Select the condition before passing QC.");
            updateInternal(job.device.token!,"On hand",detail);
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
        updateInternal(job.device.token!,inventoryStatus,undefined,receivingLocation);
      }
      record(jobId,request,actor,{ action:operation,status,detail,issues,issueUpdates:outcomes,components:parts,laptopParts,payments:paid });
      if (parts?.length) applyStock(job.intake.location,request,parts);
    }
    db.prepare("UPDATE workspace_service_jobs SET version=version+1,status=? WHERE id=?").run(status,jobId);
  });
}

function correctEvent(actor: Actor, job: Job, events: ServiceEvent[], request: string, form: FormData) {
  const target = effectiveEvents(events).find((event) => event.id === text(form,"target"));
  const reason = text(form,"correctionReason");
  check(target && reason,"Select an entry and give a reason for the correction.");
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
    check(!job.intake.stockReceipt || job.status==="Service Done","Complete this Stock IN service job or delete its receipt before service work begins.");
    check(!saleTableExists("workspace_component_moves") || !staffDb().prepare(
      "SELECT 1 FROM workspace_component_moves WHERE state='posted' AND json_extract(input,'$.job')=?"
    ).get(id),"Reverse the linked component movements before deleting this service job.");
    check(text(form,"version") === String(job.version),"This job changed. Reload it before deleting.");
    const internal = job.kind === "Internal Service";
    const closed = internal ? job.status === "Service Done" : ["Delivered","Returned Without Repair"].includes(job.status);
    const db = staffDb();
    check(!events.some((event) => event.laptopParts?.length) && !db.prepare(`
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
