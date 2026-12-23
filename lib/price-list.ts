import { monitorColumns } from "./monitor-specifications.mjs";
import { laptopPriceKey,modelPrices,productPriceKey } from "./model-prices.mjs";
import { createHash } from "node:crypto";
import { quantityProducts } from "./quantity-receipts.mjs";
import { staffDb, transact } from "./staff-db.mjs";
import { administrativeAudit,policyTable,transactionLocationsFor } from "./workspace-policy.mjs";
import { inventoryUnits,isAvailable,stockSites } from "./workspace-inventory";
import { serviceStockNotes } from "./workspace-service";

const previousLaptopColumns = ["Brand","Series","Model","Processor Brand","Processor","RAM","RAM Upgrade Option","SSD",
  "Screen Size","Resolution","Touch / Non Touch","Keyboard BL","Graphics","Condition","Offer Price"];
const laptopColumns = previousLaptopColumns.filter(column=>column!=="Keyboard BL");
const primaryLaptopColumns = ["Model","Processor","RAM"];
const accessoryColumns = ["Brand","Series","Model","Offer Price"];
const groups = [
  ["lenovo","Lenovo ThinkPad Series",laptopColumns],
  ["dell","Dell Latitude Series",laptopColumns],
  ["hp","HP EliteBook & ProBook Series",laptopColumns],
  ["apple","Apple MacBook Pro Series",laptopColumns],
  ["laptops","Other Laptops",laptopColumns],
  ["cpu","Tiny CPU",["Brand","Series","Model","Processor Brand","Processor","RAM","RAM Upgrade Option","SSD","Wi-Fi","Ports","Graphics","Offer Price"]],
  ["monitor","Monitor",["Brand","Model",...monitorColumns,"Offer Price"]],
  ["accessories","Accessories",accessoryColumns],
  ["keyboard","Keyboard",accessoryColumns],
  ["mouse","Mouse",accessoryColumns],
] as const;

type Section = typeof groups[number][0];
type Values = Record<string,string>;
type Row = {key:string;section:Section;source:Values;values:Values;version:string;modified:boolean;hasLegacyEdits?:boolean;offerManaged?:boolean;productId?:string};
type Override = {entry:string;fields:string};

export const priceListLocations = () => transactionLocationsFor("sales",stockSites.slice(0,3));
const digest = (value:unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export function laptopPriceListKey(brand:string,model:string,processor:string,ram:string) {
  const name=brand.toLowerCase();
  const section=["lenovo","dell","hp","apple"].includes(name)?name:"laptops";
  return digest([section,...[model,processor,ram].map(value=>value.toLowerCase().replace(/\s+/g,""))]);
}
const collator = new Intl.Collator("en-IN",{numeric:true,sensitivity:"base"});
const normalize = (value:string) => value.toLowerCase().replace(/\s+/g," ");
const options = (value:string) => value.split(/\s*\/\s*/).filter(Boolean);
const amount = (value:string) => Number(value.replace(/[₹,\s]/g,""));
const prices = new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR",maximumFractionDigits:2,minimumFractionDigits:0});

const priceAmount = (value:string) => /^\d+(?:\.\d+)?$/.test(value.replace(/[₹,\s]/g,"")) ? amount(value) : Infinity;

export function priceListPrice(value:string) {
  return options(value).map(option=>Number.isFinite(priceAmount(option)) ? prices.format(amount(option)) : option).join(" / ");
}

function combineLaptopValues(column:string,values:string[]) {
  const distinct = new Map<string,string>();
  for (const value of values) {
    const parts = column==="Condition" || column==="Offer Price" || /^(?:yes|no)(?:\s*\/\s*(?:yes|no))*$/i.test(value)
      ? options(value) : [value];
    for (const part of parts) {
      const normalized = normalize(part);
      if (!normalized) continue;
      const label = normalized==="fair" && column==="Condition" ? "Good"
        : normalized==="yes" ? "YES" : normalized==="no" ? "No" : part;
      const key = column==="Offer Price" && Number.isFinite(priceAmount(label)) ? String(amount(label)) : normalize(label);
      if (!distinct.has(key)) distinct.set(key,label);
    }
  }
  if (distinct.has("no") && ((distinct.has("yes") && distinct.size===2) ||
    (column==="Touch / Non Touch" && [...distinct.keys()].some(value=>value==="yes" || /\btouch\b/.test(value))))) return "YES/No";
  if (column==="Condition" && distinct.has("excellent") && distinct.size===2 && distinct.has("good")) return "Excellent";
  const matches = [...distinct.values()];
  if (column==="Offer Price") matches.sort((a,b)=>priceAmount(a)-priceAmount(b) || collator.compare(a,b));
  if (column==="Condition") matches.sort(collator.compare);
  return matches.join(" / ");
}

export function priceList(location:string) {
  const sites = priceListLocations();
  const db = staffDb();
  const overrides = new Map((policyTable("workspace_price_list_edits") ? db.prepare(
    "SELECT entry,fields FROM workspace_price_list_edits WHERE location=?"
  ).all(location) as Override[] : []).map(({entry,fields})=>[entry,JSON.parse(fields) as Values]));
  const entries = new Map<string,Row>();
  const sharedPrices=modelPrices();
  const add = (section:Section, fields:Values, identity?:string) => {
    const columns = groups.find(([id])=>id===section)![2];
    const source = Object.fromEntries(columns.map(column=>[column,fields[column]?.trim() || ""]));
    const key = digest([section,identity || Object.values(source).map(value=>value.toLowerCase().replace(/\s+/g," "))]);
    if (entries.has(key)) return;
    const override = overrides.get(key);
    const offerManaged=Boolean(identity&&sharedPrices.get(productPriceKey(identity))?.offer!=null);
    const values = {...source,...override,...(offerManaged?{"Offer Price":source["Offer Price"]}:{})};
    entries.set(key,{key,section,source,values,productId:identity,version:digest([source,override,offerManaged]),modified:!!override,offerManaged});
  };

  const laptops = new Map<string,{section:Section;variants:Map<string,Values>;offerManaged:boolean}>();
  const available = inventoryUnits().filter(unit=>isAvailable(unit)&&(!location||unit.site===location));
  const issues = serviceStockNotes(available,false);
  for (const unit of available) {
    if ([unit.remarks,unit.fields.Remarks,issues.get(unit.token)].some(note=>note&&/\b(?:circle\s+sale|for\s+circle)\b/i.test(note))) continue;
    const brand = unit.brand.toLowerCase();
    const section = brand==="lenovo" || brand==="hp" || brand==="dell" || brand==="apple" ? brand : "laptops";
    const fields:Values = {...unit.fields,Brand:unit.brand,Series:unit.series,Model:unit.model,Processor:unit.processor,
      Condition:unit.condition,"Processor Brand":unit.fields["Processor Brand"] ||
        (/^(?:AMD|Ryzen)/i.test(unit.processor) ? "AMD" : /^(?:i[3579]\b|Intel)/i.test(unit.processor) ? "Intel" : /^Apple|^M[1-9]\b/i.test(unit.processor) ? "Apple" : ""),
      "Offer Price":unit.prices["Offer Price"],
      "Touch / Non Touch":unit.fields["Touch / NOn Touch"] || unit.fields["Touch / Non Touch"],
      "RAM Upgrade Option":unit.fields["RAM Upgrade Option"] || unit.fields["RAM Upgrade"]};
    const key = laptopPriceListKey(brand,unit.model,unit.processor,fields.RAM||"");
    const previousKey = digest([section,previousLaptopColumns.map(column=>normalize(fields[column]?.trim() || ""))]);
    let group = laptops.get(key);
    if (!group) {
      group = {section,variants:new Map(),offerManaged:false};
      laptops.set(key,group);
    }
    group.variants.set(previousKey,fields);
    if(sharedPrices.get(laptopPriceKey(unit.fields))?.offer!=null)group.offerManaged=true;
  }
  for (const [key,{section,variants,offerManaged}] of laptops) {
    const merge = (legacy:boolean) => Object.fromEntries(laptopColumns.map(column=>{
      const values = [...variants].map(([variant,fields])=>(legacy ? overrides.get(variant)?.[column] : undefined) ?? fields[column] ?? "");
      const samePrimary = primaryLaptopColumns.includes(column) &&
        (!legacy || new Set(values.map(value=>value.toLowerCase().replace(/\s+/g,""))).size===1);
      const combined = samePrimary ? values[0].trim() : combineLaptopValues(column,values.map(value=>value.trim()));
      return [column,combined];
    }));
    const source = merge(false), override = overrides.get(key);
    const hasLegacyEdits = [...variants.keys()].some(variant=>overrides.has(variant));
    const values = override ? {...source,...override} : hasLegacyEdits ? merge(true) : {...source};
    if(offerManaged)values["Offer Price"]=source["Offer Price"];
    values.Condition = combineLaptopValues("Condition",[values.Condition]);
    entries.set(key,{key,section,source,values,version:digest([source,values,override,offerManaged]),modified:!!(override && Object.keys(override).length || !override && hasLegacyEdits),hasLegacyEdits,offerManaged});
  }
  for (const product of quantityProducts()) {
    if (product.serviceHold||!(location ? [location] : sites).some(site=>(product.balances[site] || 0)>0)) continue;
    const category = product.category.toLowerCase();
    const section = category==="cpu" || category==="monitor" || category==="keyboard" || category==="mouse" || category==="accessories" ? category : undefined;
    if (!section) continue;
    const [brand,...details] = (product.specifications.Brand || "").split(/\s*\|\s*/);
    const specifications:Values = {...product.specifications,Brand:brand};
    const columns = groups.find(([id])=>id===section)![2];
    for (const detail of details) {
      const separator = detail.indexOf(":");
      if (separator<0) continue;
      const label = detail.slice(0,separator).trim();
      const field = label==="RAM Upgrade" ? "RAM Upgrade Option" :
        columns.find(column=>column.toLowerCase()===label.toLowerCase()) ?? label;
      if (!specifications[field]) specifications[field] = detail.slice(separator+1).trim();
    }
    add(section,{...specifications,Model:product.specifications.Model || product.name},product.id);
  }
  return groups.flatMap(([id,title,columns])=>{
    const rows = [...entries.values()].filter(row=>row.section===id).sort((a,b)=>{
      const price = (row:Row) => Math.min(...options(row.values["Offer Price"]).map(priceAmount));
      return price(a)-price(b) || collator.compare(a.values.Model,b.values.Model);
    });
    return rows.length ? [{id,title,columns,rows}] : [];
  });
}

export function savePriceListRow(actor:{id:number;role:string},form:FormData) {
  if (actor.role!=="Owner / Super Admin") return "Workspace access required.";
  const location = String(form.get("location") ?? "");
  if (location && !priceListLocations().includes(location)) return "Select a sales location.";
  return transact(()=>{
    const item = priceList(location).flatMap(group=>group.rows).find(row=>row.key===form.get("key"));
    if (!item || item.version!==form.get("version")) return "This row changed. Reload the price list and try again.";
    const edits:Values = {};
    if (form.get("operation")!=="reset") {
      for (const [column,original] of Object.entries(item.source)) {
        if(column==="Offer Price"&&item.offerManaged)continue;
        const input = String(form.get(column) ?? original).trim();
        const value = column==="Condition" ? combineLaptopValues(column,[input]) : input;
        if (value!==original && value!==item.values[column] && value.length>160) return `Shorten ${column} to 160 characters.`;
        if (column==="Model" && !value) return "Enter a model or product name.";
        if (column==="Offer Price" && value!==original && value!==item.values[column] && value && options(value).some(option=>!/^\d{1,9}(?:\.\d{1,2})?$/.test(option.replace(/[₹,\s]/g,"")))) {
          return "Enter a valid offer price in rupees.";
        }
        if (value!==original) edits[column]=value;
      }
    }
    const fields = JSON.stringify(edits);
    staffDb().exec(`CREATE TABLE IF NOT EXISTS workspace_price_list_edits (
      location TEXT NOT NULL, entry TEXT NOT NULL, fields TEXT NOT NULL CHECK(json_valid(fields)),
      PRIMARY KEY(location,entry)
    )`);
    if (Object.keys(edits).length || item.hasLegacyEdits) staffDb().prepare(`INSERT INTO workspace_price_list_edits VALUES(?,?,?)
      ON CONFLICT(location,entry) DO UPDATE SET fields=excluded.fields`).run(location,item.key,fields);
    else staffDb().prepare("DELETE FROM workspace_price_list_edits WHERE location=? AND entry=?").run(location,item.key);
    administrativeAudit(actor.id,"Price List","Edit display row",item.values.Model,item.values,{...item.source,...edits});
    return "";
  });
}

type PriceListSnapshotRow={key:string;model:string;configuration:string;price:string};
export type PriceListChange={id:number;recorded:number;location:string;kind:"Added"|"Removed"|"Price changed";
  model:string;configuration:string;previous:string;current:string};

function priceSnapshot(location:string) {
  return priceList(location).flatMap(({rows})=>rows.map(({key,values})=>({
    key,model:[values.Brand,values.Model].filter(Boolean).join(" "),
    configuration:[values.Processor,values.RAM,values.SSD].filter(Boolean).join(" · "),
    price:priceListPrice(values["Offer Price"]),
  })));
}

export function capturePriceListChanges(locations:string[]= ["",...priceListLocations()]) {
  const db=staffDb();
  transact(()=>{
    db.exec(`CREATE TABLE IF NOT EXISTS workspace_price_list_snapshots (
      location TEXT PRIMARY KEY, rows TEXT NOT NULL CHECK(json_valid(rows))
    );
    CREATE TABLE IF NOT EXISTS workspace_price_list_changes (
      id INTEGER PRIMARY KEY, recorded INTEGER NOT NULL DEFAULT(unixepoch()), location TEXT NOT NULL,
      kind TEXT NOT NULL, model TEXT NOT NULL, configuration TEXT NOT NULL, previous TEXT NOT NULL, current TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS workspace_price_list_changes_location ON workspace_price_list_changes(location,id DESC);`);
    const read=db.prepare("SELECT rows FROM workspace_price_list_snapshots WHERE location=?");
    const update=db.prepare("INSERT INTO workspace_price_list_snapshots VALUES(?,?) ON CONFLICT(location) DO UPDATE SET rows=excluded.rows");
    const insert=db.prepare("INSERT INTO workspace_price_list_changes(location,kind,model,configuration,previous,current) VALUES(?,?,?,?,?,?)");
    for(const location of new Set(locations)){
      const current=priceSnapshot(location);
      const previous=read.get(location);
      const serialized=JSON.stringify(current);
      if(previous?.rows===serialized)continue;
      if(previous){
        const old=new Map((JSON.parse(String(previous.rows)) as PriceListSnapshotRow[]).map(row=>[row.key,row]));
        for(const row of current){
          const before=old.get(row.key);
          if(!before)insert.run(location,"Added",row.model,row.configuration,"",row.price);
          else if(before.price!==row.price)insert.run(location,"Price changed",row.model,row.configuration,before.price,row.price);
          old.delete(row.key);
        }
        for(const row of old.values())insert.run(location,"Removed",row.model,row.configuration,row.price,"");
      }
      update.run(location,serialized);
    }
  });
}

export function recentPriceListChanges(location:string) {
  return staffDb().prepare("SELECT * FROM workspace_price_list_changes WHERE location=? ORDER BY id DESC LIMIT 100")
    .all(location) as PriceListChange[];
}


export function ensurePriceListBaseline() {
  const locations=["",...priceListLocations()];
  const existing=policyTable("workspace_price_list_snapshots")
    ? new Set(staffDb().prepare("SELECT location FROM workspace_price_list_snapshots").all().map((row:{location:string})=>row.location))
    : new Set<string>();
  const missing=locations.filter(location=>!existing.has(location));
  if(missing.length)capturePriceListChanges(missing);
}
