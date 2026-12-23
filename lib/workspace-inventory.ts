import { cleanLaptopRemarks,cleanLaptopRemarkFields } from "./laptop-remarks.mjs";
import { assignedPriceFields,laptopPriceKey,modelPrices } from "./model-prices.mjs";
import { editTokenIssues,effectiveEvents,reportInventoryIssues } from "./workspace-service";
import { saleSalespersonSql, salePayments } from "./workspace-sales.mjs";
import { operationDate } from "./date-format";
import { stockOperationReferences } from "./operation-references";
import { recordedReceipts } from "./recorded-receipts";
import { recordedMoves } from "./recorded-moves";
import { recordedSales } from "./recorded-sales";
import { activityTitle,recordHref,recordRemarks,transportMethodLabel,type DisplayPayment } from "./record-display";
import { paymentDisplayLookup,recordPayments } from "./record-payments";
import { administrativeAudit,canUseLocation,canViewWorkspaceService,documentReferences,policyTable,hasWorkspacePermission,locationSettings,transactionLocationsFor } from "./workspace-policy.mjs";
import { createHash } from "node:crypto";
import { permanentDeletionScope,staffDb, transact } from "./staff-db.mjs";
import { quantityProducts, quantitySalesByLocation } from "./quantity-receipts.mjs";
import { stockTransferReferences,transferLocation } from "./stock-transfers.mjs";
import { stockReceiptNumbers,stockReceiptBatches,stockReceiptBatchHref } from "./stock-receipt-references.mjs";
import { componentActions,componentMovements } from "./workspace-components";
import { isInventoryQCSetup, pairedServiceQC, serviceAndQCLabel, serviceIssueSummary, operationLabels, serviceIssueTextError, serviceLocations, type ServiceEvent } from "./service-workflow";

export const stockSites = ["Warehouse","Bangalore store","Chennai store","Other"] as const;
export const stockColumns = [...stockSites,"In Transit","Unverified location"] as const;
export function inventoryStockSites() {
  return [...new Set([...stockSites,...locationSettings().map(({stockName})=>stockName)])];
}

export const laptopConditions = ["Excellent","Good","Fair"];
export const priceLabels = ["Offer Price","Final Price","Sale Between","Circle Price","Circle Final Price"] as const;
export const configurationLabels = ["Processor","Variant","RAM","RAM Upgrade Option","SSD","Graphics","Condition"] as const;
export const inventoryPath = "/admin/inventory";
export const inventoryUrl = (params:Record<string,string | number | undefined> = {}) => {
  const query = new URLSearchParams(Object.entries(params).filter((entry): entry is [string,string | number] => entry[1] !== undefined && entry[1] !== "").map(([key,value]) => [key,String(value)]));
  return query.size ? `${inventoryPath}?${query}` : inventoryPath;
};

export type Fields = Record<string,string>;
type StoredUnit = {token:string;serial:string;status:string|null;location:string|null;product_id:string|null;source_fields:string|null;remarks:string;final_price:number|null;sale_between:string;circle_price:number|null;circle_final_price:number|null;updated_at:number;product:string|null};
export type Unit = Omit<StoredUnit,"source_fields"|"product"> & {
  brand:string; series:string; model:string; condition:string; processor:string; fields:Fields; prices:Fields;
  modelKey:string; configKey:string; site:string; saleLocation?:boolean; retiredFaulty?:boolean;
};
export type ProductStock = ReturnType<typeof quantityProducts>[number];
export const memoryStorageCategory = "RAM and SSD";
export const otherProductsCategory = "Others";
export const cpuAccessoriesCategory = "CPU and Accessories";
const accessoryCategories=["Accessories","Keyboard","Mouse"];

export function filterProducts(products:ProductStock[],q:InventoryQuery) {
  return products.filter((p)=>(!q.product||p.id===q.product)&&
    (!q.category||p.category===q.category||
      q.category==="Accessories"&&accessoryCategories.includes(p.category)||
      q.category===cpuAccessoriesCategory&&(p.category==="CPU"||accessoryCategories.includes(p.category))||
      q.category===otherProductsCategory&&!["laptop","laptops"].includes(folded(p.category))||
      q.category===memoryStorageCategory&&["RAM","SSD"].includes(p.category))&&
    (!q.q||[p.id,p.name,...Object.values(p.specifications)].some((value)=>includes(value,q.q))));
}

export function productStockBalances(products:ProductStock[],status?:string) {
  const sold=new Map<string,Record<string,number>>();
  if(status==="sold")for(const {stock_id,location,quantity} of quantitySalesByLocation()) {
    const balances=sold.get(stock_id)??{};
    balances[location]=quantity;
    sold.set(stock_id,balances);
  }
  return new Map(products.map(({id,balances,faulty,reserved,serviceHold})=>{
    const physical=Object.fromEntries([...new Set([...Object.keys(balances),...Object.keys(faulty),...Object.keys(reserved)])]
      .filter((site)=>site!=="Reserved")
      .map((site)=>[site,(balances[site]||0)+(faulty[site]||0)+(reserved[site]||0)]));
    switch(status) {
      case "on-hand": return [id,serviceHold?{}:Object.fromEntries(stockSites.slice(0,3).map((site)=>[site,balances[site]||0]))];
      case "service": return [id,serviceHold?Object.fromEntries(
        [...new Set([...Object.keys(balances),...Object.keys(faulty)])]
          .filter(site=>site!=="Reserved"&&site!=="In Transit")
          .map(site=>[site,(balances[site]||0)+(faulty[site]||0)])
      ):faulty];
      case "sold": return [id,sold.get(id)??{}];
      case "transit": return [id,{"In Transit":physical["In Transit"]||0}];
      case "reserved": return [id,{Reserved:(balances.Reserved||0)+Object.values(reserved).reduce((sum,quantity)=>sum+quantity,0)}];
      case "qc": case "circle": case "inspection": return [id,{}];
      default: return [id,physical];
    }
  }));
}

export function productStockQuantity(balances:Record<string,number>|undefined,location?:string) {
  if(location) {
    const site=transferLocation(location)||location;
    return balances?.[site]??(site==="Unverified location"?balances?.["Location unverified"]:undefined)??0;
  }
  return Object.values(balances??{}).reduce((total,value)=>total+value,0);
}

export function productStockTotal(products:ProductStock[],balances:ReturnType<typeof productStockBalances>,location?:string) {
  return products.reduce((total,product)=>total+productStockQuantity(balances.get(product.id),location),0);
}

export function matchingStockProducts(products:ProductStock[],balances:ReturnType<typeof productStockBalances>,q:InventoryQuery) {
  const quantity=(product:ProductStock)=>productStockQuantity(balances.get(product.id),q.location);
  const byName=new Intl.Collator("en",{numeric:true,sensitivity:"base"}).compare;
  const [field,direction]=q.stockSort?.split("-")??[];
  const order=direction==="desc"?-1:1;
  return filterProducts(products,q).filter((product)=>
    (!q.stockProduct||q.stockProduct===product.id)&&(!(q.status||q.location)||quantity(product)!==0))
    .sort((a,b)=>{
      const value=field==="quantity"?quantity(a)-quantity(b):
        field==="category"?byName(a.category,b.category):byName(a.name,b.name);
      return order*value||byName(a.name,b.name)||byName(a.id,b.id);
    });
}

export type InventoryQuery = Record<string,string>;
const laptopFilterNames = new Set(["filterLocation","filterBrand","filterModel","filterProcessor","filterRam","filterSsd","filterCondition","filterAvailability"]);

export function inventorySelections(value:string|undefined) {
  return [...new Set((value ?? "").split("\n").map(item=>item.trim()).filter(Boolean))];
}

export function readInventoryQuery(params:Record<string,string|string[]|undefined>):InventoryQuery {
  return Object.fromEntries(Object.entries(params).flatMap(([key,value])=>{
    if (laptopFilterNames.has(key)) {
      const choices=inventorySelections(Array.isArray(value)?value.join("\n"):value).slice(0,60).map(choice=>choice.slice(0,150));
      return choices.length ? [[key,choices.join("\n")]] : [];
    }
    return typeof value==="string" ? [[key,value.trim().slice(0,key==="selected"?20000:150)]] : [];
  }));
}

type Row = Record<string, string | number | null>;
type MutationActor = {id:number;role:string};
const clean = (value:unknown) => String(value ?? "").trim();
const folded = (value:unknown) => clean(value).toLowerCase().replace(/\s+/g," ");
const slugKey = (values:unknown[]) => createHash("sha256").update(JSON.stringify(values.map(folded))).digest("base64url").slice(0,22);
const parsed = <T,>(value:unknown,fallback:T):T => {
  if (typeof value !== "string") return fallback;
  try { return JSON.parse(value) as T ?? fallback; } catch { return fallback; }
};
const readFields = (value: unknown): Fields => Object.fromEntries(Object.entries(parsed<Record<string,unknown>>(value,{})).map(([key,entry]) => [key,clean(entry)]));
const includes = (value:unknown,search:string) => folded(value).includes(folded(search));
const day = new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Kolkata"});
const timeDay = (seconds:unknown) => Number(seconds) > 0 ? day.format(new Date(Number(seconds)*1000)) : "";
const isoDate = (date:unknown) => {
  const value = clean(date);
  if (/^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0,10);
  const local = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(value);
  return local ? `${local[3]}-${local[2].padStart(2,"0")}-${local[1].padStart(2,"0")}` : "";
};

function recordedStockExits(db:ReturnType<typeof staffDb>,tokens:Set<string>) {
  const locations = new Map<string,{date:string;posted:boolean;faulty:boolean;sites:Set<string>}>();
  const add = (token:string,date:string,location:unknown,posted=false,faulty=false) => {
    const key = token.toLowerCase();
    if (!tokens.has(key)) return;
    const site = transferLocation(location);
    if (!site && !faulty) return;
    const current = locations.get(key);
    if (!current || date > current.date || (date===current.date && posted && !current.posted)) {
      locations.set(key,{date,posted,faulty,sites:new Set(site?[site]:[])});
    } else if (date === current.date && posted === current.posted) {
      if (site) current.sites.add(site);
      current.faulty ||= faulty;
    }
  };
  const table = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?");
  const posted = new Set<string>();
  if (table.get("workspace_sales") && table.get("workspace_sale_lines")) {
    const active = table.get("workspace_sale_voids")
      ? "AND NOT EXISTS (SELECT 1 FROM workspace_sale_voids v WHERE v.sale_id=s.id)" : "";
    const sales = db.prepare(`
      SELECT l.stock_id,s.sold_on,s.location FROM workspace_sale_lines l
      JOIN workspace_sales s ON s.id=l.sale_id
      WHERE l.kind='laptop' ${active} ORDER BY s.sold_on DESC,s.posted_at DESC,s.id DESC
    `).all() as {stock_id:string;sold_on:string;location:string}[];
    for (const sale of sales) {
      const key = sale.stock_id.toLowerCase();
      if (!tokens.has(key) || posted.has(key) || !transferLocation(sale.location)) continue;
      add(sale.stock_id,operationDate(sale.sold_on),sale.location,true);
      posted.add(key);
    }
  }
  for (const sale of recordedSales()) for (const line of sale.lines) {
    if (line.laptop) add(line.stockId,sale.date,sale.location);
  }
  if (table.get("workspace_import_rows") && table.get("workspace_import_batches")) {
    const dispositions = db.prepare(`
      SELECT r.normalized FROM workspace_import_rows r
      JOIN workspace_import_batches b ON b.id=r.batch_id
      WHERE b.approved_at IS NOT NULL AND r.kind='history' AND r.sheet='INOUT'
        AND lower(json_extract(r.normalized,'$."IN / OUT"')) LIKE 'disposition%'
    `).all() as {normalized:string}[];
    for (const row of dispositions) {
      const fields = readFields(row.normalized);
      if (/void|revers|cancel/i.test(fields.Status || "")) continue;
      for (const value of (fields["Token NO."] || fields["Token No."] || "").split(/[,;\n]/)) {
        const token = value.trim().replace(/^(\d+)\.0+$/,"$1");
        const disposition = fields["IN / OUT"] || "";
        const faulty = /dismantled for spare parts/i.test(disposition) || /\bfor spares\b/i.test(fields.Remarks || "") ||
          (token === "241" && /supplier return/i.test(disposition));
        add(token,operationDate(fields.Date),fields["From Location"],false,faulty);
      }
    }
  }
  return locations;
}

export function inventoryUnits(): Unit[] {
  const db=staffDb();
  const archived = policyTable("workspace_deleted_keys") ? `AND NOT EXISTS (
    SELECT 1 FROM workspace_deleted_keys d WHERE d.scope='faulty-inventory' AND d.key=u.token COLLATE NOCASE
  )` : "";
  const rows = db.prepare(`
    SELECT u.*, i.product FROM inventory_units u LEFT JOIN inventory i ON i.id=u.product_id
    WHERE u.status IS NOT 'Receipt voided' ${archived} ORDER BY CAST(u.token AS INTEGER),u.token
  `).all() as StoredUnit[];
  const saleSites=new Set(transactionLocationsFor("sales",stockSites.slice(0,3)));
  const soldTokens=new Set(rows.filter(unit=>unit.status==="Sold").map(unit=>unit.token.toLowerCase()));
  const exits=soldTokens.size ? recordedStockExits(db,soldTokens) : undefined;
  const managedPrices=modelPrices();
  return rows.map(({source_fields,product,...unit}) => {
    const clearQC=unit.status==="On hand"||unit.status==="Sold";
    const fields = cleanLaptopRemarkFields(readFields(source_fields),clearQC);
    const listing = parsed<{brand?:string;model?:string}>(product,{});
    const brand = fields.Brand || listing.brand || "Unverified";
    const model = fields.Model || listing.model || "Unverified";
    const series = fields.Series || "";
    const exit=exits?.get(unit.token.toLowerCase());
    const retiredFaulty=unit.status==="Sold" && (exit?.faulty || (!exit && /\bfor spares\b/i.test(unit.remarks || "")));
    const condition = retiredFaulty ? "Faulty" : fields.Condition || "";
    const processor = fields.Variant || fields.Processor || "";
    const site = unit.status === "In Transit" ? "In Transit" : transferLocation(unit.location) || (exit?.sites.size===1 ? [...exit.sites][0] : "Unverified location");
    const prices = {
      "Offer Price":fields["Offer Price"] || fields["Offer price"] || "", "Final Price":clean(unit.final_price ?? fields["Final Price"]),
      "Sale Between":unit.sale_between || fields["Sale Between"] || "", "Circle Price":clean(unit.circle_price ?? fields["Circle Price"]),
      "Circle Final Price":clean(unit.circle_final_price ?? fields["Circle Final Price"]),
      ...assignedPriceFields(managedPrices.get(laptopPriceKey(fields))),
    };
    return {...unit,remarks:cleanLaptopRemarks(unit.remarks,clearQC),status:retiredFaulty?"Faulty":unit.status,retiredFaulty,fields,brand,model,series,condition,processor,site,prices,saleLocation:saleSites.has(site),
      modelKey:slugKey([brand,series,model]), configKey:slugKey(configurationLabels.map((key) => key === "RAM Upgrade Option" ? fields[key] || fields["RAM Upgrade"] : fields[key]))};
  });
}

export const isPhysical = (unit:Unit) => unit.status !== "Sold" && !unit.retiredFaulty;
export const isAvailable = (unit:Unit) => unit.status === "On hand" && laptopConditions.includes(unit.condition) && (unit.saleLocation??stockSites.slice(0,3).includes(unit.site as typeof stockSites[number]));
export const isService = (unit:Unit) => isPhysical(unit) && (["Service","Outside Service","Inspection Pending","Pending QC"].includes(unit.status ?? "") || unit.condition === "Service" && !["Reserved","In Transit"].includes(unit.status ?? ""));
export const isLiveLaptopStock = (unit:Unit) => isAvailable(unit) || isService(unit);
export const inventoryStatuses = {
  physical:["Total Physical Stock",isPhysical],
  "on-hand":["Available for Sale",isAvailable],
  service:["Service Stock",isService],
  qc:["QC Pending",(u:Unit) => u.status === "Pending QC"],
  reserved:["Reserved Stock",(u:Unit) => u.status === "Reserved"],
  transit:["In Transit",(u:Unit) => u.status === "In Transit"],
  sold:["Sold Records",(u:Unit) => u.status === "Sold"],
  faulty:["Faulty Stock",(u:Unit) => u.status==="Faulty" || (isPhysical(u) && u.condition==="Faulty")],
  circle:["For Circle",(u:Unit) => isPhysical(u) && (u.status === "For Circle" || u.condition === "For Circle")],
  inspection:["Inspection Pending",(u:Unit) => u.status === "Inspection Pending"],
} as const;

export function exactLaptopMatch(unit: Unit, query: string | undefined) {
  const token = /^token\s*#?\s*(\d+)$/i.exec(query?.trim() ?? "")?.[1];
  if(token)return folded(unit.token)===token;
  const cleanModel = (value: string | undefined | null) => folded(value).replace(/[^a-z0-9]/g, "");
  const name = cleanModel(query);
  if (!name) return false;
  return [unit.model,[unit.brand,unit.series,unit.model].filter(Boolean).join(" "),
    [unit.brand,unit.model].filter(Boolean).join(" "),unit.product_id,unit.token,unit.serial]
    .some((value) => cleanModel(value) === name);
}

export function filterUnits(units:Unit[],q:InventoryQuery) {
  const status = Object.hasOwn(inventoryStatuses,q.status ?? "") ? inventoryStatuses[q.status as keyof typeof inventoryStatuses][1] : null;
  const stockStatus = Object.hasOwn(inventoryStatuses,q.stockStatus ?? "") ? inventoryStatuses[q.stockStatus as keyof typeof inventoryStatuses][1] : null;
  const within = Object.hasOwn(inventoryStatuses,q.withinStatus ?? "") ? inventoryStatuses[q.withinStatus as keyof typeof inventoryStatuses][1] : null;
  const location = transferLocation(q.location) || q.location;
  const withinLocation = transferLocation(q.withinLocation) || q.withinLocation;
  const model = q.model || q.stockModel || (q.status === "on-hand" ? q.saleModel : undefined);
  const brand = q.stockBrand || q.brand;
  const search = folded(q.q).split(" ").filter(Boolean);
  const searchedToken = /^(?:token\s*#?\s*)?(\d+)$/i.exec(q.q?.trim() ?? "")?.[1];
  const selected=(key:string,normalize:(value:string)=>string=folded)=>new Set(inventorySelections(q[key]).map(normalize));
  const locations=selected("filterLocation",value=>transferLocation(value)||value);
  const brands=selected("filterBrand"), models=selected("filterModel",value=>value);
  const processors=selected("filterProcessor"), ram=selected("filterRam"), ssd=selected("filterSsd"), conditions=selected("filterCondition");
  const availabilities=inventorySelections(q.filterAvailability).flatMap(key=>Object.hasOwn(inventoryStatuses,key)
    ? [inventoryStatuses[key as keyof typeof inventoryStatuses][1]] : []);
  const matches=(choices:Set<string>,value:unknown)=>!choices.size || choices.has(folded(value));
  const explicitStatuses=[q.status,q.stockStatus,...inventorySelections(q.filterAvailability)];
  const soldSelected=explicitStatuses.includes("sold") || Boolean(q.brand && !q.status && !q.stockStatus && !q.filterAvailability);
  const faultySelected=explicitStatuses.includes("faulty");
  return units.filter((u) => (q.stockScope!=="sale-service" || isLiveLaptopStock(u) ||
    (soldSelected && u.status==="Sold") || (faultySelected && inventoryStatuses.faulty[1](u)) ||
    (searchedToken===u.token && (u.status==="Sold" || inventoryStatuses.faulty[1](u)))) &&
    (!locations.size || locations.has(u.site)) && (!models.size || models.has(u.modelKey)) &&
    (!availabilities.length || availabilities.some(predicate=>predicate(u))) &&
    matches(brands,u.brand) && matches(processors,u.processor) && matches(ram,u.fields.RAM) && matches(ssd,u.fields.SSD) && matches(conditions,u.condition) &&
    (!status || status(u)) && (!stockStatus || stockStatus(u)) && (!within || within(u)) && (search.every((term) => [u.token,u.serial,u.brand,u.series,u.model,u.processor,u.product_id].some((value) => includes(value,term))) || exactLaptopMatch(u,q.q))
    && (!brand || folded(u.brand) === folded(brand)) && (!model || u.modelKey === model)
    && (!q.config || u.configKey === q.config) && (!q.condition || u.condition === q.condition)
    && (!location || u.site === location) && (!withinLocation || u.site === withinLocation) && (!q.processor || includes(u.processor,q.processor))
    && (!q.ram || includes(u.fields.RAM,q.ram)) && (!q.ssd || includes(u.fields.SSD,q.ssd)));
}

export function laptopInventorySearch(units:Unit[],query:InventoryQuery) {
  const matches=filterUnits(units,query);
  if(!query.q?.trim()||query.token||query.model||query.product||query.stockCategory||
    query.status||query.stockStatus||query.filterAvailability)return {matches,soldSearchMatch:false};
  const sold=filterUnits(units,{...query,status:"sold"});
  const searchedToken=/^(?:token\s*#?\s*)?(\d+)$/i.exec(query.q.trim())?.[1];
  const exactSold=Boolean(searchedToken&&sold.some(unit=>unit.token===searchedToken));
  return {matches:exactSold?[]:matches.filter(unit=>unit.status!=="Sold"),soldSearchMatch:sold.length>0};
}

export function stockCounts(units:Unit[]) {
  const physical = units.filter(isPhysical);
  return {available:units.filter(isAvailable).length,service:units.filter(isService).length,total:physical.length,
    reserved:physical.filter(({status}) => status === "Reserved").length,
    sites:Object.fromEntries([...inventoryStockSites(),"In Transit","Unverified location"].map((site) => [site,physical.filter((unit) => unit.site===site).length]))};
}

export function groupStock(units:Unit[], config=false) {
  const groups = new Map<string,Unit[]>();
  for (const unit of units) {
    const key = config ? unit.configKey : unit.modelKey;
    const list = groups.get(key);
    if (list) list.push(unit); else groups.set(key,[unit]);
  }
  return [...groups].map(([key,items]) => ({key,unit:items[0],items,counts:stockCounts(items)})).sort((a,b) => {
    const label = (u:Unit) => config ? [u.processor,u.fields.RAM,u.fields.SSD,u.condition].join(" ") : [u.brand,u.series,u.model].join(" ");
    return label(a.unit).localeCompare(label(b.unit),"en",{numeric:true,sensitivity:"base"});
  });
}

export type InventoryEvent = {
  key:string; date:string; type:string; item:string; kind:"laptop"|"product"; processor:string; ram:string; ssd:string;
  qty:number|null; from:string; to:string; condition:string; amount:number|null; reference:string; href?:string; itemHref?:string;
  notes:string; actor:string; category?:string; itemName?:string; payments?:DisplayPayment[]; details?:Fields; at?:number; before?:Fields; after?:Fields; historical?:boolean; countsForAnalysis?:boolean;
};
type PartialEvent = Pick<InventoryEvent,"key"|"date"|"type"|"item"|"kind"> & Partial<InventoryEvent>;

function eventFields(value:Fields|undefined) {
  return value ? Object.fromEntries(Object.entries(value).map(([key,item])=>[key,clean(item)])) : undefined;
}

function eventMoney(paise:unknown) {
  const value=numberOrNull(paise);
  return value===null?"":new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR"}).format(value/100);
}

function serviceHistoryDetails(event:ServiceEvent):Fields {
  const {detail,issues,issueUpdates}=event;
  const problems=[...(issues??[]).map(({problem,repair,parts})=>[problem,repair,parts].filter(Boolean).join(" · ")),
    ...(issueUpdates??[]).map(serviceIssueSummary)];
  return {
    ...Object.fromEntries(Object.entries(detail).map(([key,value])=>[
      key.replace(/([a-z])([A-Z])/g,"$1 $2").replace(/^./,(letter)=>letter.toUpperCase()),value,
    ])),
    ...(problems.length?{"Identified problems":problems.join("\n")}:{}),
    ...(event.payments?.length?{"Service payments":event.payments.map((payment)=>
      [eventMoney(payment.amount),payment.method,payment.reference].filter(Boolean).join(" · ")).join("\n")}:{}),
  };
}

function legacyType(value:string) {
  if (/revers|void|cancel/i.test(value)) return "Reversal";
  if (/replac/i.test(value)) return "Replacement";
  if (/return/i.test(value)) return "Customer Return";
  if (/qc.*pending|pending.*qc/i.test(value)) return "QC Pending";
  if (/qc.*fail/i.test(value)) return "QC Failed";
  if (/qc/i.test(value)) return "QC Completion";
  if (/swap/i.test(value)) return "Component Swap";
  if (/remov/i.test(value)) return "Component Removal";
  if (/add|install/i.test(value)) return "Component Addition";
  if (/sale|sold|stock out/i.test(value)) return "Stock OUT / Sale";
  if (/^service stock move$/i.test(value)) return "Service Stock Move";
  if (/^service move$/i.test(value)) return "Service Move";
  if (/service/i.test(value)) return "Service";
  if (/transfer|move/i.test(value)) return "Stock Transfer";
  if (/adjust/i.test(value)) return "Stock Adjustment";
  if (/^in$|stock in|receiv/i.test(value)) return "Stock IN";
  return value || "Historical Stock Activity";
}

export function inventoryEvents(units:Unit[],products:ProductStock[],scope?:{kind:InventoryEvent["kind"];items:string[];detailHistory?:boolean}): InventoryEvent[] {
  const db = staffDb();
  const tables = new Set((db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as {name:string}[]).map(({name}) => name));
  const rows = (sql:string,...params:(string|number)[]) => db.prepare(sql).all(...params) as Row[];
  const unitMap = new Map(units.map((unit) => [folded(unit.token),unit]));
  const productMap = new Map(products.map((product) => [folded(product.id),product]));
  const detailHistory = scope?.detailHistory;
  const wanted = scope ? new Set(scope.items.map(folded)) : null;
  const result: InventoryEvent[] = [];
  const historicalReferences = new Map<string,string>();
  const add = (row:PartialEvent) => {
    if (!row.item || (scope && (scope.kind !== row.kind || !wanted?.has(folded(row.item))))) return;
    const unit = row.kind === "laptop" ? unitMap.get(folded(row.item)) : undefined;
    const product = row.kind === "product" ? productMap.get(folded(row.item)) : undefined;
    const itemHref = row.kind === "laptop" ? inventoryUrl({token:unit?.token || row.item}) : product ? inventoryUrl({product:product.id}) : undefined;
    const category = row.kind==="laptop" ? "Laptop" : product?.category;
    const itemName = unit ? [unit.brand,unit.series,unit.model].filter(Boolean).join(" ") : product?.name;
    result.push({itemHref,category,itemName,processor:"",ram:"",ssd:"",qty:null,from:"",to:"",condition:"",amount:null,reference:"",notes:"",actor:"",...row,before:eventFields(row.before),after:eventFields(row.after),details:eventFields(row.details)});
  };
  for (const move of componentMovements()) {
    if (move.state==="draft") continue;
    const type=componentActions[move.input.action];
    const base={date:move.date,reference:"Component movement",href:`/admin/components?view=history&entry=${move.id}`,
      notes:[move.input.reason,move.input.remarks,move.reversal_reason].filter(Boolean).join(" · "),actor:move.actor,
      countsForAnalysis:move.state==="posted"};
    for(const [index,line] of move.entries.entries()) add({...base,key:`component-move:${move.id}:product:${index}`,
      type:move.state==="reversed"?`${type} (Reversed)`:type,item:line.product,kind:"product",qty:Math.abs(line.delta),
      from:line.delta<0?move.location:"",to:line.delta>0?move.location:"",condition:line.bucket});
    if (!move.entries.length) add({...base,key:`component-move:${move.id}:product`,type:move.state==="reversed"?`${type} (Reversed)`:type,
      item:move.input.product,kind:"product",qty:move.input.quantity,from:move.location,to:move.location});
    for(const [index,unit] of move.units.entries()) if(!unit.job) add({...base,key:`component-move:${move.id}:laptop:${index}`,
      type:move.state==="reversed"?`${type} (Reversed)`:type,item:unit.token,kind:"laptop",qty:move.input.quantity,
      from:move.location,to:move.location,before:{[unit.field]:unit.before},after:{[unit.field]:unit.after}});
  }
  const operationReferences = stockOperationReferences();
  const stockNumbers = stockReceiptNumbers();
  const stockBatches=stockReceiptBatches();
  for (const kind of ["laptop","product"] as const) {
    const table = kind === "laptop" ? "workspace_laptop_receipts" : "workspace_quantity_receipts";
    if (!tables.has(table) || scope && scope.kind !== kind) continue;
    const hasReceiptFields=kind==="product"&&detailHistory&&tables.has("workspace_quantity_receipt_fields");
    const receiptRows = rows(`SELECT r.*,u.name AS author,${kind === "laptop" ? "line.token AS item" : "r.product_id AS item"}
      ${hasReceiptFields?",f.specifications AS receipt_fields":""}
      FROM ${table} r LEFT JOIN workspace_users u ON u.id=r.owner_id
      ${kind === "laptop" ? "JOIN workspace_laptop_receipt_units line ON r.id=line.receipt_id" : ""}
      ${hasReceiptFields?"LEFT JOIN workspace_quantity_receipt_fields f ON f.receipt_id=r.id":""}`);
    const voided = new Map(tables.has("workspace_stock_receipt_voids") ? rows(`SELECT v.*,u.name AS author FROM workspace_stock_receipt_voids v LEFT JOIN workspace_users u ON u.id=v.deleted_by`).map((r) => [r.receipt_id,r]) : []);
    const corrections = tables.has("workspace_receipt_corrections") ? rows(`SELECT c.*,u.name AS author FROM workspace_receipt_corrections c LEFT JOIN workspace_users u ON u.id=c.owner_id ORDER BY c.id`) : [];
    for (const r of receiptRows) {
      const item=clean(r.item), id=clean(r.id), href=`/admin/stock/in/${id}`, reference=operationReferences.get(href) || stockNumbers.get(id) || "Stock receipt";
      const snapshot=readFields(r.specifications), removed=voided.get(r.id);
      if (detailHistory && removed) continue;
      const base={item,kind,href,reference,qty:kind==="laptop"?1:Number(r.quantity),...eventSpecs(snapshot)};
      const receiptEdits=corrections.filter((entry) => entry.receipt_id===r.id);
      const initial=detailHistory?receiptEdits[0]:undefined;
      const batch=stockBatches.get(id);
      add({...base,href:batch?stockReceiptBatchHref(batch):href,key:`in:${batch??id}:${item}`,date:clean(initial?.previous_date??r.received_on),at:Number(r.received_at),type:"Stock IN",to:clean(r.location),condition:clean(r.condition)||base.condition,notes:kind==="laptop"?cleanLaptopRemarks(clean(initial?.previous_remarks??r.remarks),true):clean(initial?.previous_remarks??r.remarks),actor:clean(r.author),countsForAnalysis:!removed,details:kind==="laptop"?{Graphics:snapshot.Graphics}:detailHistory?{...readFields(r.receipt_fields),"Health percentage":clean(r.health)}:undefined});
      if (removed) add({...base,key:`in-void:${id}:${item}`,date:timeDay(removed.deleted_at),at:Number(removed.deleted_at),type:"Stock IN Reversal",from:clean(r.location),notes:clean(removed.reason),actor:clean(removed.author)});
      for (const c of receiptEdits) {
        add({...base,key:`in-edit:${c.id}:${item}`,date:timeDay(c.corrected_at),at:Number(c.corrected_at),type:"Stock IN Correction",to:clean(r.location),notes:clean(c.reason),actor:clean(c.author),
          before:{Date:clean(c.previous_date),Remarks:clean(c.previous_remarks)},after:{Date:clean(c.next_date),Remarks:clean(c.next_remarks)}});
      }
    }
  }
  const voidedSales = new Map(tables.has("workspace_sale_voids") ? rows(`SELECT v.*,u.name AS author FROM workspace_sale_voids v
    LEFT JOIN workspace_users u ON u.id=v.voided_by`).map((r) => [r.sale_id,r]) : []);
  const inventoryReturns=tables.has("workspace_inventory_returns")?rows(
    "SELECT r.*,u.name AS author FROM workspace_inventory_returns r JOIN workspace_users u ON u.id=r.actor"
  ):[];
  const returnedSaleTokens=new Map<string,string>();
  const returnSaleDetails=new Map<Row["sale_id"],{date:string;customer:Fields}>();
  if(detailHistory&&scope?.kind==="laptop"){
    for(const row of inventoryReturns){
      const token=clean(row.token);
      if(!row.sale_id||!wanted?.has(folded(token)))continue;
      const snapshot=parsed<{before?:Fields}>(row.returned,{});
      const original=folded(snapshot.before?.Token);
      if(original&&original!==folded(token))returnedSaleTokens.set(`${row.sale_id}:${original}`,token);
    }
  }
  if (tables.has("workspace_sale_lines")) {
    const accountLists = new Map<number,DisplayPayment[]>();
    const sales = rows(`SELECT l.*,s.sold_on,s.posted_at,s.location,s.customer_snapshot,s.total,s.received,s.outstanding,${saleSalespersonSql()} AS author FROM workspace_sale_lines l JOIN workspace_sales s ON s.id=l.sale_id LEFT JOIN workspace_users u ON u.id=s.seller_id`);
    const corrections = tables.has("workspace_sale_corrections") ? rows(`SELECT c.*,u.name AS author FROM workspace_sale_corrections c LEFT JOIN workspace_users u ON u.id=c.corrected_by ORDER BY c.id`) : [];
    const payments = detailHistory&&tables.has("workspace_sale_payments") ? rows(`SELECT p.*,u.name AS author FROM workspace_sale_payments p
      LEFT JOIN workspace_users u ON u.id=p.received_by`) : [];
    const paymentCorrections = detailHistory&&tables.has("workspace_sale_payment_corrections") ? rows(`SELECT c.*,u.name AS author
      FROM workspace_sale_payment_corrections c LEFT JOIN workspace_users u ON u.id=c.corrected_by ORDER BY c.id`) : [];
    const paymentDeletions = detailHistory&&tables.has("workspace_sale_payment_deletions") ? rows(`SELECT d.*,u.name AS author
      FROM workspace_sale_payment_deletions d LEFT JOIN workspace_users u ON u.id=d.deleted_by`) : [];
    for (const r of sales) {
      if(detailHistory&&!returnSaleDetails.has(r.sale_id))returnSaleDetails.set(r.sale_id,{date:clean(r.sold_on),customer:readFields(r.customer_snapshot)});
      const snapshot=readFields(r.snapshot), removed=voidedSales.get(r.sale_id);
      if (detailHistory && removed) continue;
      const [processor,ram,ssd]=(snapshot.configuration||"").split(" / ");
      const originalToken=clean(r.stock_id);
      const linkedToken=r.kind==="laptop"?returnedSaleTokens.get(`${r.sale_id}:${folded(originalToken)}`):undefined;
      const base={item:linkedToken||originalToken,kind:r.kind==="laptop"?"laptop" as const:"product" as const,qty:Number(r.quantity),from:clean(r.location),
        href:`/admin/sales/${r.sale_id}`,reference:`SALE-${r.sale_id}`,...eventSpecs(snapshot),processor:processor||"",ram:ram||"",ssd:ssd||"",condition:snapshot.condition||""};
      if(!scope||scope.kind==="product"){
        const changes=parsed<{componentChanges?:Record<string,{removed:string;removeQty:number;destination:string}>}>(r.snapshot,{}).componentChanges;
        for(const [part,change] of Object.entries(changes ?? {})){
          if(!change.removed||!["usable","faulty"].includes(change.destination))continue;
          add({key:`sale-part-return:${r.sale_id}:${r.line}:${part}`,date:clean(r.sold_on),at:Number(r.posted_at),
            type:"Component Returned",item:change.removed,kind:"product",qty:change.removeQty*Number(r.quantity),to:clean(r.location),
            condition:change.destination,href:base.href,reference:base.reference,actor:clean(r.author),
            notes:`${part} removed from ${base.kind==="laptop"?"token":"product"} ${base.item}`,countsForAnalysis:!removed});
        }
      }
      if(detailHistory&&(base.kind!==scope?.kind||!wanted?.has(folded(base.item))))continue;
      const edits=corrections.filter((entry)=>entry.sale_id===r.sale_id);
      const initialSale=detailHistory?parsed<{date?:string;customer?:Fields}>(edits[0]?.previous,{}):{};
      const customer=readFields(r.customer_snapshot);
      const beforeUpgrade=parsed<{preInstall?:Fields}>(r.snapshot,{}).preInstall ?? {};
      const upgrades=Object.fromEntries(["RAM","SSD"].filter(key=>Object.hasOwn(beforeUpgrade,key) && snapshot[key.toLowerCase()]).map(key=>[key+" Upgrade", [beforeUpgrade[key],snapshot[key.toLowerCase()]].filter(Boolean).join(" → ")]));
      const saleId=Number(r.sale_id);
      if(!accountLists.has(saleId)) accountLists.set(saleId,salePayments(saleId).map(payment=>({account:payment.account,amount:eventMoney(payment.amount)})));
      const saleDetails={
        Customer:customer.name,Phone:customer.phone,"Customer reference":customer.reference,"Bargaining category":customer.bargaining,
        ...upgrades,...(linkedToken?{"Original sale token":originalToken}:{}),
      };
      add({...base,key:`sale:${r.sale_id}:${r.line}`,date:clean(initialSale.date??r.sold_on),at:Number(r.posted_at),type:"Stock OUT / Sale",amount:Number(r.unit_price)*Number(r.quantity)/100,actor:clean(r.author),countsForAnalysis:!removed,details:saleDetails,payments:accountLists.get(saleId)});
      for(const payment of payments.filter((entry)=>entry.sale_id===r.sale_id)) {
        const deletion=paymentDeletions.find((entry)=>entry.sale_id===r.sale_id&&entry.line===payment.line);
        if (deletion) continue;
        const edits=paymentCorrections.filter((entry)=>entry.sale_id===r.sale_id&&entry.line===payment.line);
        const initial=readFields(edits[0]?.previous);
        const paymentBase={...base,qty:null,details:{"Payment method":initial.method??clean(payment.method),
          "Payment reference":clean(payment.reference)},notes:initial.remarks??clean(payment.remarks)};
        add({...paymentBase,key:`payment:${r.sale_id}:${payment.line}:${r.line}`,date:initial.date||clean(payment.received_on),
          type:"Sale Payment",amount:Number(initial.amount??payment.amount)/100,actor:clean(payment.author)});
        for(const edit of edits) {
          const paymentValues=(value:unknown)=>{const f=readFields(value);return {
            Account:f.account,Method:f.method,Amount:eventMoney(f.amount),Date:f.date,Remarks:f.remarks,
            "Expected payment":f.expected,"Follow-up":f.followUp,
          };};
          add({...base,key:`payment-edit:${edit.id}:${r.line}`,date:timeDay(edit.corrected_at),at:Number(edit.corrected_at),
            type:"Sale Payment Correction",qty:null,actor:clean(edit.author),notes:clean(edit.reason),
            before:paymentValues(edit.previous),after:paymentValues(edit.updated)});
        }

      }
      if(removed) add({...base,key:`sale-void:${r.sale_id}:${r.line}`,date:timeDay(removed.voided_at),at:Number(removed.voided_at),type:"Sale Reversal",from:"",to:clean(r.location),notes:clean(removed.reason),actor:clean(removed.author)});
      for(const c of edits) {
        add({...base,key:`sale-edit:${c.id}:${r.line}`,date:timeDay(c.corrected_at),at:Number(c.corrected_at),type:"Sale Correction",actor:clean(c.author),notes:clean(c.reason),
          before:safeSaleChanges(c.previous,detailHistory),after:safeSaleChanges(c.updated,detailHistory)});
      }
    }
  }
  if (tables.has("workspace_transfer_items")) {
    const transferNumbers=stockTransferReferences();
    const moves=rows(`SELECT i.*,t.departed_on,t.dispatched_at,t.source,t.destination,t.purpose,t.status AS transfer_status,t.dispatch,u.name AS author,
      (SELECT details FROM workspace_transfer_events e WHERE e.transfer_id=t.id AND e.type='Dispatch' ORDER BY id LIMIT 1) AS original_dispatch,
      coalesce((SELECT occurred_on FROM workspace_transfer_events e WHERE e.transfer_id=t.id AND e.type='Dispatch' ORDER BY id LIMIT 1),t.departed_on) AS original
      FROM workspace_transfer_items i JOIN workspace_transfers t ON t.id=i.transfer_id JOIN workspace_users u ON u.id=t.created_by`);
    const edits=rows(`SELECT e.*,u.name AS author FROM workspace_transfer_events e LEFT JOIN workspace_users u ON u.id=e.user_id WHERE e.type IN ('Correction','Delete')`);
    const receipts=detailHistory ? rows(`SELECT e.*,u.name AS author FROM workspace_transfer_events e
      LEFT JOIN workspace_users u ON u.id=e.user_id WHERE e.type='Receive'`) : [];
    for(const r of moves) {
      const moveEdits=edits.filter((event)=>event.transfer_id===r.transfer_id);
      if (detailHistory && (r.transfer_status==="Cancelled"||moveEdits.some((event)=>event.type==="Delete"))) continue;
      const snapshot=parsed<{fields?:Fields;issue?:string;issues?:string[];remarks?:string;movingService?:boolean}>(r.snapshot,{}), dispatch=readFields((detailHistory?r.original_dispatch:null)??r.dispatch);
      const base={item:clean(r.stock_id),kind:r.kind==="laptop"?"laptop" as const:"product" as const,qty:Number(r.sent),
        from:clean(r.source),to:clean(r.destination),href:`/admin/transfers/${r.transfer_id}`,
        reference:operationReferences.get(`/admin/transfers/${r.transfer_id}`) ?? transferNumbers.get(Number(r.transfer_id)) ?? "",...eventSpecs(snapshot.fields ?? {})};
      const type=r.purpose==="Service Move"&&r.source!==r.destination?"Service Stock Move":clean(r.purpose);
      const received=receipts.filter((event)=>event.transfer_id===r.transfer_id);
      const receiver=received.length===1?readFields(received[0].details).receiver||clean(received[0].author):"";
      add({...base,key:`move:${r.transfer_id}:${r.line}`,date:clean(detailHistory?r.original:r.departed_on),at:Number(r.dispatched_at),type:type==="Stock Move"?"Stock Transfer":type,notes:r.kind==="quantity"?[...(snapshot.issues??[]),snapshot.remarks].filter(Boolean).join(" · "):cleanLaptopRemarks(dispatch.issuesByToken==="true"?snapshot.issue:dispatch.issue,!/^Service/.test(type)&&!snapshot.movingService),actor:clean(r.author),
        details:detailHistory?{"Sent through":transportMethodLabel(dispatch.sentThrough),Carrier:dispatch.carrier,"Received by":receiver,Destination:dispatch.outsideDestination,Purpose:dispatch.outsidePurpose}:undefined,
        before:{Location:base.from,Condition:base.condition},after:{Location:base.to,Condition:/^Service/.test(type)?"Service":base.condition}});
      for(const receipt of received) {
        add({...base,key:`move-receive:${receipt.id}:${r.line}`,date:clean(receipt.occurred_on),at:Number(receipt.recorded_at),
          type:"Transfer Received",actor:clean(receipt.author),details:{"Received by":readFields(receipt.details).receiver||clean(receipt.author)}});
      }
      for(const edit of moveEdits) {
        const details=parsed<{reason?:string;previous?:Fields;updated?:Fields}>(edit.details,{});
        add({...base,key:`move-edit:${edit.id}:${r.line}`,date:clean(edit.occurred_on),at:Number(edit.recorded_at),type:edit.type==="Delete"?"Transfer Reversal":"Transfer Correction",
          from:edit.type==="Delete"?base.to:base.from,to:edit.type==="Delete"?base.from:base.to,
          notes:details.reason||"",before:details.previous,after:details.updated,actor:clean(edit.author)});
      }
    }
  }
  if (tables.has("workspace_service_events")) {
    const serviceReferences=documentReferences("service");
    const serviceRows=rows(`SELECT e.payload,e.id,j.id AS job_id,j.kind,j.status AS job_status,j.device,j.intake,u.name AS author FROM workspace_service_events e
      JOIN workspace_service_jobs j ON j.id=e.job_id LEFT JOIN workspace_users u ON u.id=e.actor_id ORDER BY e.rowid`);
    const serviceEvents=serviceRows.map((row)=>({row,event:parsed<ServiceEvent|null>(row.payload,null)}));
    const serviceById=new Map(serviceEvents.flatMap(({event})=>event?[[event.id,event] as const]:[]));
    const jobsWithQC=new Set(serviceEvents.filter(({event})=>event?.action==="qc").map(({row})=>row.job_id));
    const correctedQC=new Map(effectiveEvents(serviceEvents.flatMap(({event})=>event?[event]:[]))
      .filter(event=>event.action==="qc").map(event=>[event.id,event]));
    const paired=pairedServiceQC(serviceEvents.flatMap(({row,event})=>event?[{jobId:String(row.job_id),event}]:[]));
    for(const {row:r,event} of serviceEvents) {
      const e=event?.action==="qc"?correctedQC.get(event.id)??event:event;
      if(!e || paired.qcIds.has(e.id) || e.action==="move"&&!detailHistory || detailHistory&&r.job_status==="Deleted")continue;
      const qcSetup=isInventoryQCSetup(e);
      if(qcSetup&&jobsWithQC.has(r.job_id))continue;
      const device=readFields(r.device), intake=readFields(r.intake);
      const internal=r.kind==="Internal Service";
      const location=intake.location;
      const work=e.detail.work || (e.detail.inventoryDisposition==="Service"?e.issues?.map(issue=>issue.problem).join(" · "):undefined) || e.issueUpdates?.map((issue) => issue.notes).filter(Boolean).join(", ") || e.detail.remarks || e.detail.reason || "";
      const targetEvent=e.target?serviceById.get(e.target):undefined;
      const pairedQC=paired.completions.get(e.id);
      const completionQC=pairedQC?(correctedQC.get(pairedQC.id)??pairedQC):undefined;
      const qc=Boolean(completionQC)||e.action==="qc"||e.status==="QC Pending"||targetEvent?.action==="qc";
      const href=qc?`/admin/service?${new URLSearchParams({qc:"1",job:String(r.job_id),history:"1"})}#service-history`
        :`/admin/service?job=${r.job_id}&history=1`;
      const base={date:completionQC?.detail.date||e.detail.date||timeDay(e.at/1000),at:e.at/1000,href,reference:serviceReferences.get(String(r.job_id))??"Service record",actor:(e.action==="qc"?clean(e.detail.inspector):"")||clean(r.author)||clean(e.actor),notes:work};
      if((internal||detailHistory&&scope?.kind==="laptop") && device.token) {
        const type=completionQC?serviceAndQCLabel:qcSetup?"QC Pending":e.action==="qc"?e.detail.result==="Fail"?"QC Failed":"QC Completion":e.action==="complete"?"Service Done":e.action==="inspect"?"Inspection":
          e.action==="move"?"Service Location Updated":e.action==="receive"?e.detail.inventoryDisposition==="Service"?"Service Move":"Service Opened":e.action==="correct"?"Service Correction":e.action==="delete"?"Service Reversal":operationLabels[e.action]||"Service Activity";
        const previous=e.target?serviceById.get(e.target)?.detail:undefined;
        add({...base,key:`svc:${r.id}`,item:device.token,kind:"laptop",type,qty:1,to:location,condition:completionQC?.detail.condition||e.detail.condition,
          details:detailHistory||e.action==="qc"||e.status==="QC Pending"?{
            ...serviceHistoryDetails(e),
            ...(completionQC?{...serviceHistoryDetails(completionQC),"Service Done By":e.detail.completedBy,
              "QC Done By":completionQC.detail.inspector,"QC Status":"Done"}:e.status==="QC Pending"?{"QC Status":"Pending"}:{}),
          }:undefined,
          before:e.action==="qc"?Object.fromEntries(["RAM","SSD"].flatMap((part)=>
            Object.hasOwn(e.detail,"Previous "+part)?[[part,e.detail["Previous "+part]]]:[])):
            detailHistory&&previous&&e.changes?Object.fromEntries(Object.keys(e.changes).map((key)=>[key,previous[key]])):undefined,
          after:e.changes||Object.fromEntries(["Processor","RAM","SSD","Graphics","condition"].flatMap((key)=>(completionQC?.detail[key]||e.detail[key])?[[key,completionQC?.detail[key]||e.detail[key]]]:[]))});
      }
      for(const [i,part] of (e.laptopParts??[]).entries()) {
        if(internal||detailHistory&&scope?.kind==="laptop") add({...base,key:`svc-part:${r.id}:${i}`,item:device.token,kind:"laptop",
          type:part.action==="Swapped"?"Component Swap":part.action==="Added"?"Component Addition":part.action==="Removed"||part.action==="Transferred out"?"Component Removal":"Component Replacement",
          qty:1,to:location,details:detailHistory?{Component:part.part,Action:part.action,"Related token":part.donorToken||"","Source reference":part.sourceReference||""}:undefined,
          notes:[part.part,part.donorToken&&`Token ${part.donorToken}`,part.sourceReference].filter(Boolean).join(" · "),
          before:{[part.part]:part.before},after:{[part.part]:part.after}});
      }
      for(const [i,component] of (e.components??[]).entries()) {
        if ((internal||detailHistory&&scope?.kind==="laptop")&&device.token) add({...base,key:`svc-stock-laptop:${r.id}:${i}`,item:device.token,kind:"laptop",qty:component.quantity,
          type:component.action==="Installed"?"Component Addition":"Component Removal",notes:[component.name||component.product,component.notes].filter(Boolean).join(" · "),to:location});
      }
    }
    if(tables.has("workspace_service_stock")) {
      for(const r of rows(`SELECT s.*,e.payload,j.id AS job_id,j.status AS job_status,j.device,u.name AS author FROM workspace_service_stock s
        JOIN workspace_service_events e ON e.id=s.event_id JOIN workspace_service_jobs j ON j.id=e.job_id JOIN workspace_users u ON u.id=e.actor_id`)) {
        if (detailHistory&&r.job_status==="Deleted") continue;
        const e=parsed<ServiceEvent|null>(r.payload,null);
        const token=readFields(r.device).token;
        const delta=Number(r.delta), used=delta<0;
        add({key:`part-stock:${r.event_id}:${r.product_id}:${r.bucket}`,date:e?.detail.date||timeDay((e?.at??0)/1000),at:(e?.at??0)/1000,type:e?.action==="correct"?"Component Correction":used?"Component Installed":"Component Returned",
          item:clean(r.product_id),kind:"product",qty:Math.abs(delta),from:used?clean(r.location):"",to:used?"":clean(r.location),condition:clean(r.bucket),
          reference:serviceReferences.get(String(r.job_id))??"Service record",href:`/admin/service?job=${r.job_id}&history=1`,notes:[token&&`Token ${token}`,e?.detail.reason].filter(Boolean).join(" · "),actor:clean(r.author)});
      }
    }
  }
  if (tables.has("workspace_import_rows")&&tables.has("workspace_import_batches")) {
    const links=new Map<string,string>();
    const dates=new Map<string,string>();
    const keyFor=(batch:string,sheet:string,row:number)=>JSON.stringify([batch,sheet,row]);
    for(const receipt of recordedReceipts()) for(const {edit,date} of receipt.lines) {
      if(edit) {
        const key=keyFor(edit.batch,edit.sheet,edit.row);
        links.set(key,`/admin/stock/in/${receipt.id}`);
        dates.set(key,date);
      }
    }
    for(const move of recordedMoves()) if(move.edit) {
      const key=keyFor(move.edit.batch,move.edit.sheet,move.edit.row);
      links.set(key,`/admin/transfers/${move.key}`);
      dates.set(key,move.date);
    }
    const saleReturns=new Map<string,string>();
    const salesBySource=new Map<string,ReturnType<typeof recordedSales>[number]>();
    for(const sale of recordedSales()) {
      const href=sale.nativeId?`/admin/sales/${sale.nativeId}`:sale.href;
      const key=keyFor(sale.batch,sale.sheet,sale.row);
      links.set(key,href);
      salesBySource.set(key,sale);
      dates.set(key,sale.date);
      for(const entry of sale.returns) if(entry.Reference) saleReturns.set(JSON.stringify([sale.batch,entry.Reference]),href+"?tab=returns");
    }
    const payments=paymentDisplayLookup();
    for(const r of rows(`SELECT r.batch_id,r.sheet,r.source_row,r.normalized FROM workspace_import_rows r JOIN workspace_import_batches b ON b.id=r.batch_id
      WHERE b.approved_at IS NOT NULL AND r.kind='history'`)) {
      const f=readFields(r.normalized);
      const tokens=(f["Token NO."]||f["Token No."]||"").split(/[,;\n]/).map((token)=>token.trim().replace(/^(\d+)\.0+$/,"$1")).filter(Boolean);
      const ids=(f["Product ID"]||"").split(/[,;\n]/).map((id)=>id.trim()).filter(Boolean);
      const action=[f.Action||f["IN / OUT"],!f.Action&&!f["IN / OUT"]?f.Status:"",f["To Location"]==="SOLD"?"Sold":""].filter(Boolean).join(" ");
      const type=legacyType(action);
      if(detailHistory&&type!=="Reversal"&&/^(reversed|voided|cancelled|canceled)$/i.test(f.Status||""))continue;
      const from=f["From Location"]||"",to=f["To Location"]||"";
      const key=keyFor(clean(r.batch_id),clean(r.sheet),Number(r.source_row));
      const sale=salesBySource.get(key);
      const summaryFields=Object.fromEntries(Object.entries(f).filter(([label])=>/customer|phone|contact number|payment|bargain|(?:ram|ssd) upgrade/i.test(label)));
      if(sale)Object.assign(summaryFields,{
        Customer:sale.customer,Phone:sale.phone,"Customer reference":sale.customerReference || f["Customer Reference"],"Bargaining category":sale.bargaining || f["Bargaining Category"],
      });
      const receiptReference=type==="Stock IN"?operationReferences.get(links.get(key)??""):undefined;
      const base={type,date:dates.get(key) ?? (isoDate(f.Date)||operationDate(undefined)),from,to,...eventSpecs(f),reference:receiptReference||f.Reference||f["Transaction Reference"]||`Record ${r.source_row}`,
        href:links.get(key) ??
          (/return|replacement/i.test(type) && f.Reference ? saleReturns.get(JSON.stringify([r.batch_id,f.Reference])) : undefined) ??
          recordHref(clean(r.batch_id),clean(r.sheet),Number(r.source_row)),
        payments:activityTitle(type)==="Sale"?recordPayments(payments,clean(r.batch_id),f):undefined,
        notes:[recordRemarks(f.Remarks||f.Notes||f.Reason),recordRemarks(f.Status)].filter(Boolean).join(" · "),actor:f["Updated By"]||f["Done By"]||"",details:{
          ...(detailHistory?Object.fromEntries(Object.entries(f).filter(([label])=>/refund|receiv.*by|qc.*by|inspector|os installation|sent through|technician|problem|issue|repair|part|replacement|previous|updated|graphics/i.test(label))):{}),
          ...summaryFields,
        },historical:true,countsForAnalysis:true};
      for(const token of new Set(tokens)) {
        const notes=["Stock Transfer","Stock IN","Service Move","Service Stock Move"].includes(type)
          ?cleanLaptopRemarks(base.notes,!/^Service/.test(type)):base.notes;
        const key=`workbook:${r.batch_id}:${r.sheet}:${r.source_row}:t:${token}`;
        const reference=f.Reference||f["Transaction Reference"];
        if(detailHistory&&reference)historicalReferences.set(key,reference);
        add({...base,key,item:token,kind:"laptop",qty:1,notes,amount:tokens.length===1&&f["Sold Amount"]?numberOrNull(f["Sold Amount"]):null});
      }
      for(const id of new Set(ids)) {
        const key=`workbook:${r.batch_id}:${r.sheet}:${r.source_row}:p:${id}`;
        const reference=f.Reference||f["Transaction Reference"];
        if(detailHistory&&reference)historicalReferences.set(key,reference);
        add({...base,key,item:id,kind:"product",category:productMap.get(folded(id))?.category||f.Category||undefined,
          qty:ids.length===1?numberOrNull(f.Quantity||f.Qty||f["Total QTY"]):null,amount:ids.length===1?numberOrNull(f["Sold Amount"]):null});
      }
    }
  }
  for(const r of rows(`SELECT m.*,d.occurred_on,d.sale_amount,d.customer,d.phone,d.payment_reference,r.payment_details,c.previous_component,c.component_context,r.movement_type,r.token,r.product_snapshot,r.remarks AS details,c.laptop_token,s.email
    FROM movements m LEFT JOIN staff s ON s.id=m.staff_id LEFT JOIN movement_details d ON d.movement_id=m.id
    LEFT JOIN movement_records r ON r.movement_id=m.id LEFT JOIN movement_components c ON c.movement_id=m.id`)) {
    const snapshot=parsed<{details?:{label:string;value:string}[];condition?:string}>(r.product_snapshot,{});
    const item=clean(r.token||r.laptop_token||r.product_id);
    const kind=r.token||r.laptop_token||unitMap.has(folded(item))?"laptop" as const:"product" as const;
    const key=`legacy:${r.id}`;
    if(detailHistory&&clean(r.reference))historicalReferences.set(key,clean(r.reference));
    add({key,date:detailHistory?isoDate(r.occurred_on):isoDate(r.occurred_on)||timeDay(r.recorded_at),at:Number(r.recorded_at),type:legacyType(clean(r.movement_type)),item,kind,
      ...eventSpecs(Object.fromEntries((Array.isArray(snapshot.details)?snapshot.details:[]).map(({label,value})=>[label,value]))),condition:snapshot.condition||"",
      from:clean(r.source),to:clean(r.destination),qty:Math.abs(Number(r.quantity)),amount:numberOrNull(r.sale_amount),reference:clean(r.reference),notes:clean(r.details||r.notes),actor:clean(r.email),details:{Customer:clean(r.customer),Phone:clean(r.phone),
        "Payment reference":clean(r.payment_reference),"Payment details":clean(r.payment_details),
        "Previous component":clean(r.previous_component),"Component changes":clean(r.component_context),"Recorded date":timeDay(r.recorded_at)},
      historical:true,countsForAnalysis:true});
  }
  if(tables.has("workspace_inventory_audit")) for(const r of rows(`SELECT a.*,u.name AS author FROM workspace_inventory_audit a JOIN workspace_users u ON u.id=a.actor`)) {
    add({key:`inventory-edit:${r.id}`,date:timeDay(r.changed_at),at:Number(r.changed_at),type:clean(r.action),item:clean(r.token),kind:"laptop",
      actor:clean(r.author),notes:clean(r.reason),before:readFields(r.previous),after:readFields(r.updated),
      to:clean(r.audit_location)||unitMap.get(folded(r.token))?.site||"",
      reference:r.physical_audit_id?"AUD-"+String(r.physical_audit_id).padStart(4,"0"):"Inventory edit",
      href:r.physical_audit_id?"/admin/audit?id="+r.physical_audit_id:inventoryUrl({token:clean(r.token)})});
  }
  const settlements = tables.has("workspace_replacements") ? rows("SELECT * FROM workspace_replacements") : [];
  for(const r of inventoryReturns) {
    if (detailHistory && voidedSales.has(r.sale_id)) continue;
    const target=clean(r.token), location=clean(r.location), reference=clean(r.reference), href=inventoryUrl({token:target});
    const settlement = settlements.find((entry) => entry.original_sale_id===r.sale_id && entry.token===r.token);
    const refund = settlement?.refund_account_id ? Number(settlement.credit)-Number(settlement.applied) : 0;
    const sale=returnSaleDetails.get(r.sale_id);
    const returned=parsed<{before:Fields;after:Fields}>(r.returned,{before:{},after:{}});
    const base={date:clean(r.occurred_on),at:Number(r.recorded_at),kind:"laptop" as const,qty:1,reference,href:r.sale_id?`/admin/sales/${r.sale_id}?tab=returns`:href,
      details:detailHistory?{"Replacement token":clean(r.replacement_token),"Returned token":target,"Refund amount":refund ? eventMoney(refund) : "",
        "Refund account":clean(settlement?.refund_account_name),...(sale?{Customer:sale.customer.name,Phone:sale.customer.phone,
          "Original sale date":sale.date,"Original sale token":returned.before?.Token||target}:{})}:undefined,
      actor:clean(r.author),notes:clean(r.reason),countsForAnalysis:true};
    add({...base,key:`return:${r.id}`,type:"Customer Return",item:target,to:location,...eventSpecs(returned.before),condition:returned.after.Condition||"Service",...returned});
    if(r.replacement_token) {
      const replacement=parsed<{before:Fields;after:Fields}>(r.replacement,{before:{},after:{}});
      add({...base,key:`replacement-original:${r.id}`,type:"Replacement",item:target,to:location,notes:`Replacement token ${r.replacement_token} · ${base.notes}`});
      if (!settlement?.replacement_sale_id) add({...base,key:`replacement-out:${r.id}`,type:"Replacement Issued",item:clean(r.replacement_token),from:location,...eventSpecs(replacement.before),...replacement});
    }
  }
  const hidden = new Set<string>();
  if (detailHistory) {
    for (const reversal of result.filter((event)=>/reversal/i.test(event.type))) {
      hidden.add(reversal.key);
      const reference=folded(historicalReferences.get(reversal.key));
      if (!reference) continue;
      const related=result.filter((event)=>event.key!==reversal.key&&
        folded(event.item)===folded(reversal.item)&&folded(historicalReferences.get(event.key))===reference&&
        (!event.date||!reversal.date||event.date<=reversal.date));
      const originals=related.filter((event)=>!(/reversal|correction/i.test(event.type)));
      if (originals.length===1) for (const event of related) hidden.add(event.key);
    }
  }
  return result.filter((event)=>!hidden.has(event.key)).sort((a,b)=>b.date.localeCompare(a.date)||(b.at??0)-(a.at??0)||b.key.localeCompare(a.key,undefined,{numeric:true}));
}

function safeSaleChanges(input:unknown,customerDetails=false) {
  const {date,expectedDate,outstandingReason,customer}=parsed<{
    date?:string;expectedDate?:string;outstandingReason?:string;customer?:Fields;
  }>(input,{});
  return Object.fromEntries([["Sale date",date],["Expected payment",expectedDate],["Outstanding reason",outstandingReason],
    ...(customerDetails&&customer?[["Customer",customer.name],["Phone",customer.phone],["Email",customer.email],
      ["Customer location",customer.location],["Customer remarks",customer.remarks]]:[]),
  ].filter(([,value])=>value));
}

function eventSpecs(f:Fields) {
  return {processor:f.Variant||f.Processor||"",ram:f.RAM||"",ssd:f.SSD||"",condition:f.Condition||""};
}
const numberOrNull = (value:unknown) => clean(value) && Number.isFinite(Number(String(value).replaceAll(",",""))) ? Number(String(value).replaceAll(",","")) : null;

export function transactionLocations(event:InventoryEvent) {
  return [...new Set([event.from,event.to].filter(Boolean).map((site)=>transferLocation(site)||site))];
}

export function filterEvents(events:InventoryEvent[],q:InventoryQuery) {
  const matches = events.filter((event) => (!q.transaction || event.type === q.transaction) && (!q.from || event.date >= q.from)
    && (!q.to || event.date && event.date <= q.to) && (!q.txToken || includes(event.item,q.txToken))
    && (!q.txLocation || transactionLocations(event).includes(transferLocation(q.txLocation)||q.txLocation))
    && (!q.txCategory || folded(event.category)===folded(q.txCategory))
    && (!q.txItem || includes(event.itemName,q.txItem))
    && (!q.txConfig || [event.processor,event.ram,event.ssd,event.condition].some((text)=>includes(text,q.txConfig)))
    && (!q.q || [event.item,event.notes,event.reference,event.type].some((text)=>includes(text,q.q))));
  if(q.txSort==="name-asc" || q.txSort==="name-desc") {
    const compare=new Intl.Collator("en",{numeric:true,sensitivity:"base"}).compare;
    const direction=q.txSort==="name-desc"?-1:1;
    matches.sort((a,b)=>Number(!a.itemName)-Number(!b.itemName) || direction*compare(a.itemName??"",b.itemName??""));
  }
  return matches;
}

export const editableDetails = ["Serial number","Brand","Series","Model","Processor Brand","Processor","Variant","RAM","RAM Upgrade Option","SSD","Graphics","Screen Size","Resolution","Touch / NOn Touch","Keyboard BL","Display","Keyboard","Remarks"] as const;
export function tokenValues(unit:Unit):Fields {
  return {...Object.fromEntries(editableDetails.map((key)=>[key,unit.fields[key]||""])),"Serial number":unit.serial,Remarks:unit.remarks,...unit.prices};
}

export function inventoryVersion(unit:Unit) {
  return createHash("sha256").update(JSON.stringify([unit.token,unit.updated_at,unit.status,unit.location,unit.fields,tokenValues(unit)])).digest("hex");
}

export function archiveFaultyInventory(actor:MutationActor,form:FormData):string {
  if(actor.role!=="Owner / Super Admin")return "Workspace access required.";
  const token=clean(form.get("token")),version=clean(form.get("version")),reason=clean(form.get("reason"));
  if(!token||!version||!reason||reason.length>500)return "Give a reason for removing this token.";
  return transact(()=>{
    const archive=permanentDeletionScope("faulty-inventory");
    if(archive.has(token))return "";
    const unit=inventoryUnits().find((entry)=>entry.token===token);
    if(!unit?.retiredFaulty||inventoryVersion(unit)!==version)return "The faulty token changed. Reload and try again.";
    archive.save(unit.token);
    administrativeAudit(actor.id,"Inventory","Archive faulty token",unit.token,{status:unit.status,location:unit.site},{status:"Archived"},reason);
    return "";
  });
}

export function canReportInventoryIssues(actor:MutationActor,unit:Unit) {
  return (isAvailable(unit)||unit.status==="Unverified"&&!isService(unit))&&
    canViewWorkspaceService(actor)&&hasWorkspacePermission(actor,"Service & QC","Create")&&
    canUseLocation(actor,unit.site)&&transactionLocationsFor("service",serviceLocations).includes(unit.site);
}

export function recordInventoryIssueDisposition(actor:MutationActor&{name:string},form:FormData) {
  const token=clean(form.get("token")),version=clean(form.get("version")),disposition=form.get("disposition");
  const issues=form.getAll("issue").map(clean).filter(Boolean);
  if(!issues.length||issues.length>30)return "Add between 1 and 30 issues.";
  for(const [index,issue] of issues.entries()){
    const error=serviceIssueTextError(issue);
    if(error)return `Issue ${index+1}: ${error}`;
  }
  if(disposition!=="sale"&&disposition!=="service")return "Choose the laptop’s condition after recording the issues.";
  return transact(()=>{
    const unit=inventoryUnits().find(row=>row.token===token);
    if(!unit||!canReportInventoryIssues(actor,unit))return "This laptop is unavailable for service intake at your assigned locations.";
    if(inventoryVersion(unit)!==version)return "This laptop changed. Reload its overview before saving.";
    if(disposition==="sale"&&!isAvailable(unit))return "This laptop is unavailable for sale.";
    reportInventoryIssues(actor,token,unit.site,issues,disposition);
    return "";
  });
}

export function editInventory(actor:MutationActor,form:FormData,auditContext?:{id:number;location:string}):string {
  if(actor.role!=="Owner / Super Admin"&&!(auditContext&&hasWorkspacePermission(actor,"Audit","Edit")&&
    hasWorkspacePermission(actor,"Inventory","Edit")&&canUseLocation(actor,auditContext.location)))return "Inventory correction access is required.";
  const mode=String(form.get("mode")??""), reason=clean(form.get("reason"));
  const tokens=form.getAll("token").map(clean);
  const versions=form.getAll("version").map(clean);
  if(!reason||reason.length>500)return "Enter a reason for the change (up to 500 characters).";
  if(!["prices","details"].includes(mode)||!tokens.length||tokens.length>3000||tokens.length!==versions.length||new Set(tokens.map(folded)).size!==tokens.length) return "Check the selected tokens.";
  const apply=()=>{
    const units=new Map(inventoryUnits().map((u)=>[folded(u.token),u]));
    const selected=tokens.map((token)=>units.get(folded(token)));
    if(selected.some((u,index)=>!u||inventoryVersion(u)!==versions[index]))return "Stock changed since the preview. Reload and review the affected tokens.";
    const db=staffDb();
    if(auditContext&&(mode!=="details"||selected[0]?.site!==auditContext.location||selected[0]?.status==="Receipt voided"))
      return "This laptop is no longer available for correction at the audit location.";
    if(mode==="details" && (selected.length!==1 || selected[0]?.status==="Sold" || selected[0]?.status==="In Transit")) return "Details can be edited for one in-stock laptop.";
    const keys=mode==="prices"?priceLabels:auditContext?[...editableDetails,"Condition"]:editableDetails;
    const changes:Fields={};
    for(const key of keys) {
      const raw=form.get(key);
      if(typeof raw!=="string")continue;
      const value=raw.trim();
      if(mode==="prices"&&!value)continue;
      if(value.length>(key==="Remarks"?2000:key==="Serial number"?80:150))return `Check ${key}.`;
      if(mode==="prices"&&key!=="Sale Between"&&!/^\d{1,9}$/.test(value))return `Enter ${key} in whole rupees.`;
      changes[key]=value;
    }
    if(!Object.keys(changes).length)return "Enter at least one value to update.";
    if(auditContext&&changes.Condition!==undefined&&changes.Condition!==selected[0]?.condition&&!laptopConditions.includes(changes.Condition))
      return "Choose Excellent, Good or Fair. Use Service & QC for a change in service status.";
    if(mode==="details") {
      const missing=["Brand","Model",...(isAvailable(selected[0]!)?["Serial number"]:[])].filter(field=>!changes[field]);
      if(missing.length)return `Fill in the required fields before saving: ${missing.join(", ")}.`;
      if(changes["Serial number"] && changes["Serial number"]!==selected[0]!.serial&&db.prepare("SELECT 1 FROM inventory_units WHERE token<>? AND serial=? COLLATE NOCASE AND status IS NOT 'Receipt voided'").get(selected[0]!.token,changes["Serial number"]))return "That serial number is already in use.";
    }
    let issueNotes:string|undefined;
    if(mode==="details"&&!auditContext&&form.has("serviceIssueVersion")){
      const unit=selected[0]!;
      const issues=editTokenIssues(actor,unit,form,changes.Remarks ?? unit.remarks,reason,isService(unit));
      if(issues.error)return issues.error;
      changes.Remarks=issues.remarks!;
      issueNotes=issues.issueNotes;
    }
    db.exec(`CREATE TABLE IF NOT EXISTS workspace_inventory_audit (
      id INTEGER PRIMARY KEY,token TEXT NOT NULL REFERENCES inventory_units(token),actor INTEGER NOT NULL REFERENCES workspace_users(id),
      changed_at INTEGER NOT NULL,action TEXT NOT NULL, reason TEXT NOT NULL, previous TEXT NOT NULL,updated TEXT NOT NULL
    ); CREATE INDEX IF NOT EXISTS workspace_inventory_audit_token ON workspace_inventory_audit(token,id);`);
    const update=db.prepare("UPDATE inventory_units SET serial=?,remarks=?,final_price=?,sale_between=?,circle_price=?,circle_final_price=?,source_fields=?,updated_at=unixepoch() WHERE token=?");
    if(auditContext&&!db.prepare("SELECT 1 FROM pragma_table_info('workspace_inventory_audit') WHERE name='physical_audit_id'").get()) {
      db.exec("ALTER TABLE workspace_inventory_audit ADD COLUMN physical_audit_id INTEGER; ALTER TABLE workspace_inventory_audit ADD COLUMN audit_location TEXT;");
    }
    const audit=db.prepare(auditContext
      ?"INSERT INTO workspace_inventory_audit(token,actor,changed_at,action,reason,previous,updated,physical_audit_id,audit_location) VALUES(?,?,unixepoch(),?,?,?,?,?,?)"
      :"INSERT INTO workspace_inventory_audit(token,actor,changed_at,action,reason,previous,updated) VALUES(?,?,unixepoch(),?,?,?,?)");
    for(const u of selected as Unit[]) {
      const before:Fields={...tokenValues(u),Condition:u.condition,
        "Offer Price":u.fields["Offer Price"] || u.fields["Offer price"] || "",
        "Final Price":clean(u.final_price ?? u.fields["Final Price"])};
      const updated=issueNotes===undefined?changes:{...changes,"Service Issues":issueNotes};
      if(issueNotes!==undefined)before["Service Issues"]=u.fields["Service Issues"] ?? "";
      const after={...before,...updated};
      const touched=Object.keys(updated).filter((key)=>before[key]!==after[key]);
      if(!touched.length)continue;
      const fields={...u.fields,...Object.fromEntries(touched.map((key)=>[key,after[key]]))};
      if(mode==="details"&&Object.hasOwn(fields,"Serial Number")) fields["Serial Number"]=after["Serial number"];
      update.run(after["Serial number"],after.Remarks,numberOrNull(after["Final Price"]),after["Sale Between"],numberOrNull(after["Circle Price"]),numberOrNull(after["Circle Final Price"]),JSON.stringify(fields),u.token);
      const relevant=(values:Fields)=>JSON.stringify(Object.fromEntries(touched.map((key)=>[key,values[key]])));
      audit.run(u.token,actor.id,auditContext?"Physical Audit Correction":mode==="prices"?"Price Change":"Details Change",
        reason,relevant(before),relevant(after),...(auditContext?[auditContext.id,auditContext.location]:[]));
    }
    return "";
  };
  return auditContext?apply():transact(apply);
}

export function modelAnalysis(units:Unit[],events:InventoryEvent[]) {
  const today=day.format(new Date());
  const ago=(days:number)=>day.format(new Date(Date.now()-days*86400000));
  const liveKeys=new Set(events.filter((event)=>!event.historical).map((event)=>`${event.type}:${folded(event.item)}:${event.date}`));
  const historicalKeys=new Set<string>();
  const counting=events.filter((event)=>{
    if(!event.countsForAnalysis)return false;
    if(!event.historical)return true;
    const key=`${event.type}:${folded(event.item)}:${event.date}`;
    if(event.date&&(liveKeys.has(key)||historicalKeys.has(key)))return false;
    historicalKeys.add(key);
    return true;
  });
  const sum=(list:InventoryEvent[])=>list.reduce((n,e)=>n+(e.qty??0),0);
  const sales=counting.filter(({type})=>type==="Stock OUT / Sale");
  const received=counting.filter(({type})=>type==="Stock IN");
  const available=units.filter(isAvailable);
  const byLocation=inventoryStockSites().map((location)=>{
    const last30=sum(sales.filter((e)=>e.date>=ago(29)&&e.date<=today&&transferLocation(e.from)===location));
    const stock=available.filter((u)=>u.site===location).length;
    return {location,last30,stock,shortage:Math.max(0,last30-stock),surplus:Math.max(0,stock-last30)};
  });
  const transferable=byLocation.reduce((n,r)=>n+r.surplus,0);
  const shortage=byLocation.reduce((n,r)=>n+r.shortage,0);
  const physical=units.filter(isPhysical);
  const oldestByToken=new Map<string,string>();
  for(const {item,date} of received) if(date&&(!oldestByToken.has(folded(item))||date<oldestByToken.get(folded(item))!))oldestByToken.set(folded(item),date);
  const ages=physical.flatMap((u)=>{const date=oldestByToken.get(folded(u.token));return date?[Math.max(0,Math.floor((Date.parse(today)-Date.parse(date))/86400000))]:[];});
  const ids=[...new Set(units.map((u)=>u.product_id).filter((id):id is string=>!!id))];
  const enquiries=ids.length?(staffDb().prepare(`SELECT count(*) AS count FROM laptop_enquiries WHERE product_id IN (${ids.map(()=>"?").join(",")})`).get(...ids) as {count:number}).count:null;
  return {received:sum(received),sold:sum(sales),returned:sum(counting.filter((e)=>e.type==="Customer Return")),replacements:sum(counting.filter((e)=>e.type==="Replacement")),
    salesWindows:[7,30,60].map((d)=>({days:d,qty:sum(sales.filter((e)=>e.date>=ago(d-1)&&e.date<=today))})),
    age:ages.length?Math.round(ages.reduce((a,b)=>a+b,0)/ages.length):null,ageCoverage:ages.length,enquiries,byLocation,suggested:Math.max(0,shortage-transferable)};
}

export function postInventoryReturn(actor:MutationActor,form:FormData, settlement?:{originalSaleId:number;replacementSaleId?:number}):string {
  if(actor.role!=="Owner / Super Admin")return "Owner access is required.";
  const token=clean(form.get("token")), version=clean(form.get("version")), date=clean(form.get("date"));
  const place=clean(form.get("location")), reason=clean(form.get("reason")), reference=clean(form.get("reference"));
  const replacementToken=clean(form.get("replacement"));
  if(!token||!/^\d{4}-\d{2}-\d{2}$/.test(date)||date>day.format(new Date())||!inventoryStockSites().includes(place)||
    !reason||reason.length>500||!reference||reference.length>150)return "Enter a valid date, location, sale reference and reason.";
  const parsedDate=new Date(date+"T00:00:00Z");
  if(!Number.isFinite(parsedDate.getTime())||parsedDate.toISOString().slice(0,10)!==date)return "Choose a valid return date.";
  const record = () => {
    const db=staffDb();
    const units=inventoryUnits();
    const original=units.find((unit)=>folded(unit.token)===folded(token));
    if(!original||original.status!=="Sold"||inventoryVersion(original)!==version)return "The sold token changed. Reload and try again.";
    const has=(name:string)=>Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name));
    if(has("workspace_service_jobs")&&db.prepare(`SELECT 1 FROM workspace_service_jobs WHERE device_id=?
      AND status NOT IN ('Delivered','Returned Without Repair','Deleted','Service Done')`).get(`token:${folded(token)}`))return "Close the open service job before returning this token.";
    const hasLinkedReturns=has("workspace_inventory_returns") && db.prepare("SELECT 1 FROM pragma_table_info('workspace_inventory_returns') WHERE name='sale_id'").get();
    const active=has("workspace_sale_voids")?"AND s.id NOT IN (SELECT sale_id FROM workspace_sale_voids)":"";
    const sale=settlement?db.prepare("SELECT id,sold_on FROM workspace_sales WHERE id=?").get(settlement.originalSaleId):has("workspace_sale_lines")?db.prepare(`
      SELECT id,sold_on FROM (
        SELECT s.id,s.sold_on,s.posted_at AS chronology FROM workspace_sale_lines l JOIN workspace_sales s ON s.id=l.sale_id
        WHERE l.kind='laptop' AND l.stock_id=? ${active}
        ${hasLinkedReturns?`UNION ALL SELECT s.id,r.occurred_on,r.recorded_at FROM workspace_inventory_returns r
          JOIN workspace_sales s ON s.id=r.sale_id WHERE r.replacement_token=? ${active}`:""}
      ) ORDER BY chronology DESC LIMIT 1
    `).get(original.token,...(hasLinkedReturns?[original.token]:[])):undefined;
    if(sale&&!settlement&&db.prepare("SELECT 1 FROM workspace_sale_lines WHERE sale_id=? AND kind='laptop' AND stock_id=?").get(sale.id,original.token)) {
      return "Use Replacement and Refund to settle this workspace sale.";
    }
    if(sale&&date<String(sale.sold_on))return "The return date cannot precede the sale.";
    const replacement=replacementToken?units.find((unit)=>folded(unit.token)===folded(replacementToken)):undefined;
    if(replacementToken&&(!replacement||(settlement ? replacement.status!=="Sold" : !isAvailable(replacement)||replacement.site!==place)))return "Select an available replacement at the receiving location.";
    const referenceLabel=sale&&reference!==`SALE-${sale.id}`?`SALE-${sale.id} · ${reference}`:reference;
    const snapshot=(unit:Unit,updated:Fields)=>JSON.stringify({
      before:{Processor:unit.processor,RAM:unit.fields.RAM,SSD:unit.fields.SSD,Condition:unit.condition,Status:unit.status,Location:unit.location,UpdatedAt:unit.updated_at},after:updated,
    });
    db.exec(`CREATE TABLE IF NOT EXISTS workspace_inventory_returns (
      id INTEGER PRIMARY KEY,token TEXT NOT NULL REFERENCES inventory_units(token),replacement_token TEXT REFERENCES inventory_units(token),
      actor INTEGER NOT NULL REFERENCES workspace_users(id),occurred_on TEXT NOT NULL,recorded_at INTEGER NOT NULL,
      location TEXT NOT NULL,reference TEXT NOT NULL,reason TEXT NOT NULL,returned TEXT NOT NULL,replacement TEXT,sale_id INTEGER
    );`);
    if(!db.prepare("SELECT 1 FROM pragma_table_info('workspace_inventory_returns') WHERE name='sale_id'").get()) {
      db.exec("ALTER TABLE workspace_inventory_returns ADD COLUMN sale_id INTEGER");
    }
    db.prepare(`INSERT INTO workspace_inventory_returns
      (token,replacement_token,actor,occurred_on,recorded_at,location,reference,reason,returned,replacement,sale_id)
      VALUES(?,?,?,?,unixepoch(),?,?,?,?,?,?)`)
      .run(original.token,replacement?.token??null,actor.id,date,place,referenceLabel,reason,
           snapshot(original,{Condition:"Service",Status:"Inspection Pending",Location:place}),
           replacement?snapshot(replacement,{Condition:replacement.condition,Status:"Sold",Location:""}):null,sale?.id??null);
    db.prepare("UPDATE inventory_units SET status='Inspection Pending',location=?,source_fields=?,updated_at=unixepoch() WHERE token=?")
      .run(place,JSON.stringify({...original.fields,Condition:"Service"}),original.token);
    if(replacement&&!settlement)db.prepare("UPDATE inventory_units SET status='Sold',location=NULL,updated_at=unixepoch() WHERE token=?").run(replacement.token);
    return "";
  };
  return settlement ? record() : transact(record);
}
