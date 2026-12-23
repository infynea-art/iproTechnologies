import { canStartWorkspaceOperation,canConfirmWorkspaceOperation,canUseLocation,hasWorkspacePermission } from "./workspace-policy.mjs";
import { componentCapacity as amount,installedCapacity,knownComponentCapacity,laptopPartCompatible,ramGeneration } from "./component-capacity.mjs";
import { createHash, randomUUID } from "node:crypto";
import { staffDb, transact } from "./staff-db.mjs";
import { quantityProducts } from "./quantity-receipts.mjs";
import { validDraftId } from "./stock-drafts.mjs";
import { transferLocation } from "./stock-transfers.mjs";
import { dateToday } from "./service-workflow";

export const componentLocations = ["Warehouse","Bangalore store","Chennai store","Other"];
export const componentActions = {
  add:"Add Component",remove:"Remove Component",replace:"Replace Component",swap:"Swap Between Laptops",
  faulty:"Mark as Faulty",restore:"Restore to Usable Stock",repair:"Send for Repair",receiveRepair:"Receive from Repair",
  supplier:"Return to Supplier",dispose:"Dispose Component",reserve:"Reserve Component",release:"Release Reservation",
} as const;

type Action = keyof typeof componentActions;
type Bucket = "usable"|"faulty"|"reserved"|"repair";
type Delta = {product:string;bucket:Bucket;delta:number};
type UnitChange = {token:string;field:"RAM"|"SSD";before:string;after:string;status?:string;updatedAt?:number;job?:string;previouslyRecorded?:boolean;jobVersion?:number};
type Input = {request:string;action:Action;product:string;removed:string;location:string;date:string;quantity:number;
  token:string;donor:string;job:string;ownership:"company"|"customer";currentInstalled:string;destination:string;bucket:string;reason:string;remarks:string;verified:boolean};
type Preview = {entries:Delta[];units:UnitChange[];version:string;date:string;quantity:number;reason:string};
type Actor = {id:number;role:string};
type MovementRow = {id:string;owner_id:number;date:string;location:string;state:string;input:string;entries:string;units:string;actor:string;sequence:number;recorded_at:number;reversedBy:string|null;reversal_reason:string|null;reversed_at:number|null};
type Product = ReturnType<typeof quantityProducts>[number];

export function componentProducts() {
  return quantityProducts().filter((product) => ["RAM","SSD","Spare Parts"].includes(product.category) ||
    /\b(?:spare parts?|battery|batteries|motherboards?|heatsinks?|cooling fan|laptop screens?|hinges?)\b/i.test(`${product.category} ${product.name}`));
}

function existing() {
  return Boolean(staffDb().prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='workspace_component_moves'").get());
}

function initialize() {
  const db=staffDb();
  db.exec(`CREATE TABLE IF NOT EXISTS workspace_component_moves (
    id TEXT PRIMARY KEY,state TEXT NOT NULL CHECK(state IN ('draft','posted','reversed')),date TEXT NOT NULL,location TEXT NOT NULL,
    input TEXT NOT NULL,entries TEXT NOT NULL,units TEXT NOT NULL,owner_id INTEGER NOT NULL REFERENCES workspace_users(id),
    recorded_at INTEGER NOT NULL, reversal_reason TEXT, reversed_at INTEGER, reversed_by INTEGER REFERENCES workspace_users(id)
  )`);
  return db;
}

export function componentMovements() {
  if (!existing()) return [];
  return (staffDb().prepare(`
    SELECT m.*,m.rowid AS sequence,u.name AS actor,a.name AS reversedBy FROM workspace_component_moves m JOIN workspace_users u ON u.id=m.owner_id LEFT JOIN workspace_users a ON a.id=m.reversed_by
    ORDER BY m.date DESC,m.recorded_at DESC,m.id DESC
  `).all() as MovementRow[]).map(({input,entries,units,...row})=>({
    ...row,input:JSON.parse(input) as Input,entries:JSON.parse(entries) as Delta[],units:JSON.parse(units) as UnitChange[],
  }));
}

export function componentLaptopOptions() {
  return (staffDb().prepare("SELECT token,location,source_fields,status,updated_at FROM inventory_units WHERE status IN ('On hand','Service','Inspection Pending','Pending QC')").all() as {
    token:string;location:string;source_fields:string|null;status:string;updated_at:number}[]).map(({token,location,source_fields,status,updated_at})=>{
    const fields = JSON.parse(source_fields ?? "{}") as Record<string,string>;
    return {token,status,updatedAt:updated_at,location:transferLocation(location),model:[fields.Brand,fields.Model].filter(Boolean).join(" "),
      RAM:fields.RAM ?? "",SSD:fields.SSD ?? ""};
  });
}

export function componentCustomerJobs() {
  const db=staffDb();
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='workspace_service_jobs'").get()) return [];
  return (db.prepare(`
    SELECT id,device,intake,version FROM workspace_service_jobs
    WHERE kind IN ('Existing Customer Service','External Customer Service')
      AND status NOT IN ('Deleted','Delivered','Returned Without Repair','Outside Service')
    ORDER BY id
  `).all() as {id:string;device:string;intake:string;version:number}[]).map(({id,device,intake,version})=>{
    const info=JSON.parse(device) as {model?:string;token?:string;specifications?:string;currentRAM?:string;currentSSD?:string};
    const job=JSON.parse(intake) as {location?:string};
    const original=(info.specifications??"").split(" / ");
    // Older intake snapshots omit empty fields. Only identify positions when the full configuration is present.
    return {id,location:transferLocation(job.location??""),model:info.model??"",token:info.token??"",version,
      RAM:info.currentRAM ?? (original.length===3 && amount(original[1]) ? original[1] : undefined),
      SSD:info.currentSSD ?? (original.length===3 && amount(original[2]) ? original[2] : undefined),
      recorded:[info.currentRAM!==undefined?"RAM":"",info.currentSSD!==undefined?"SSD":""].filter(Boolean)};
  });
}

type LaptopSubject = {
  token:string;RAM?:string;SSD?:string;status?:string;updatedAt?:number;job?:string;recorded?:string[];version?:number;
};

function verify(condition:unknown,message:string): asserts condition {
  if (!condition) throw new Error(message);
}

function inputFrom(form:FormData,draft=false): Input {
  const get=(key:string)=>String(form.get(key)??"").trim();
  const action=get("movement") as Action;
  const date=get("date");
  const day=new Date(date+"T00:00:00Z");
  verify(Object.hasOwn(componentActions,action),"Choose a component movement.");
  verify(validDraftId(get("request")),"Reload the movement form.");
  verify(draft || (Number.isFinite(day.valueOf()) && day.toISOString().slice(0,10)===date && date<=dateToday()),"Choose a valid movement date.");
  const quantity=Number(get("quantity"));
  verify(draft || (Number.isInteger(quantity) && quantity>0 && quantity<=10000),"Enter a positive quantity.");
  verify(componentLocations.includes(get("location")),"Choose a stock location.");
  verify((draft || get("reason")) && get("reason").length<=500 && get("remarks").length<=1500,"Enter a reason and check the lengths of the notes.");
  return {request:get("request"),action,product:get("product"),removed:get("removed"),location:get("location"),date,quantity,
    token:get("token"),donor:get("donor"),job:get("job"),ownership:get("ownership")==="customer"?"customer":"company",currentInstalled:get("currentInstalled").slice(0,80),destination:get("destination"),bucket:get("bucket"),
    reason:get("reason"),remarks:get("remarks"),verified:get("verified")==="yes"};
}

function balance(product:Product,bucket:Bucket,site:string) {
  return (bucket==="faulty"?product.faulty:bucket==="reserved"?product.reserved:bucket==="repair"?product.repair:product.balances)[site] ?? 0;
}

function plan(input:Input): Preview {
  const {action,quantity,location} = input;
  const inventory=componentProducts();
  const product=inventory.find(({id})=>id===input.product);
  verify(product,"Select a component from inventory.");
  const entries:Delta[]=[];
  const units:UnitChange[]=[];
  const delta=(item:Product,bucket:Bucket,change:number)=> {
    const prior=entries.find((row)=>row.product===item.id&&row.bucket===bucket);
    if(prior) prior.delta+=change;
    else entries.push({product:item.id,bucket,delta:change});
  };
  if (["add","remove","replace","swap"].includes(action)) {
    verify(input.verified,"Confirm the installed parts, available slots and component compatibility.");
    const field=product.category;
    verify(field==="RAM"||field==="SSD","Direct laptop movements require a RAM or SSD SKU. Record other laptop parts in Service.");
    verify(laptopPartCompatible(field,product.specifications),"Desktop RAM cannot be installed in a laptop.");
    const selectedCapacity=amount(product.specifications.Capacity ?? "");
    verify(selectedCapacity,"Record this component’s capacity in Stock IN before installing it.");
    const laptops=componentLaptopOptions();
    let target: LaptopSubject;
    if (input.ownership==="customer") {
      verify(action!=="swap","A direct swap is limited to company-owned laptops.");
      const job=componentCustomerJobs().find(({id})=>id===input.job);
      verify(job && job.location===location,"Choose an open customer service job at this location.");
      const recorded=job[field];
      verify(recorded!==undefined || (input.currentInstalled && knownComponentCapacity(input.currentInstalled)),
        "Enter the verified current capacity for this customer laptop, or None if the part is missing.");
      target={...job,token:job.token||job.id,job:job.id,[field]:recorded??input.currentInstalled};
    } else {
      const laptop=laptops.find(({token})=>token===input.token);
      verify(laptop && laptop.location===location,"Choose a company-owned laptop at the movement location.");
      target=laptop;
      if (input.job) {
        verify(staffDb().prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='workspace_service_jobs'").get() &&
          staffDb().prepare("SELECT 1 FROM workspace_service_jobs WHERE id=? AND kind='Internal Service' AND device_id=? AND status NOT IN ('Deleted','Service Done','Outside Service')").get(input.job,"token:"+target.token.toLowerCase()),
        "Choose an open internal service job for this token.");
      }
    }
    const removed = action==="replace" ? inventory.find(({id})=>id===input.removed) : action==="remove" ? product : undefined;
    if (action==="replace" || action==="remove") {
      verify(removed?.category===field && laptopPartCompatible(field,removed.specifications) && amount(removed.specifications.Capacity),"Choose the installed component SKU and capacity.");
      verify((input.ownership==="customer"?["customer","faulty","usable","external","disposal"]:["faulty","usable","external","disposal"]).includes(input.destination),"Choose where the removed component goes.");
      if (input.ownership==="customer" && ["faulty","usable","disposal"].includes(input.destination)) {
        verify(input.remarks,"Record the customer’s authorization to retain or dispose of the removed component.");
      }
      if (input.destination==="usable") verify(input.remarks,"Record the successful test result before returning a removed part to usable stock.");
      if(input.destination==="faulty"||input.destination==="usable") delta(removed,input.destination,quantity);
    }
    const update=(laptop:LaptopSubject,change:number,installing:boolean,removedPart?:Product)=>{
      const before=laptop[field]??"";
      const current=amount(before);
      verify(knownComponentCapacity(before),"Verify and record the laptop's current capacity before this movement.");
      verify(!removedPart || current>=amount(removedPart.specifications.Capacity ?? "")*quantity,"The removed quantity exceeds installed capacity.");
      verify(current+change>=0,"The donor laptop does not have enough installed capacity.");
      const installedType=ramGeneration(before);
      const partType=ramGeneration(product.specifications["RAM Type"]??"");
      const remaining=current-(removedPart?amount(removedPart.specifications.Capacity ?? "")*quantity:0);
      verify(field!=="RAM" || !installedType || !partType || !installing || installedType===partType || remaining===0,
        "The selected RAM generation conflicts with the RAM that will remain installed.");
      const after=current+change;
      units.push({token:laptop.token,field,before,status:laptop.status,updatedAt:laptop.updatedAt,job:laptop.job,jobVersion:laptop.version,previouslyRecorded:laptop.job?laptop.recorded?.includes(field):undefined,after:installedCapacity(after,field==="RAM"?(remaining>0?installedType||partType:installing?partType:""):"")});
    };
    if (action==="swap") {
      const donor=laptops.find(({token})=>token===input.donor);
      verify(donor && donor.token!==target.token && donor.location===location,"Choose a different company-owned donor at the same location.");
      update(donor,-selectedCapacity*quantity,false,product);
      update(target,selectedCapacity*quantity,true);
    } else {
      const added=action==="remove"?0:selectedCapacity*quantity;
      const removedAmount=removed?amount(removed.specifications.Capacity ?? "")*quantity:0;
      if (added) delta(product,"usable",-quantity);
      update(target,added-removedAmount,added>0,removed);
    }
  } else {
    if (action==="faulty") {delta(product,"usable",-quantity); delta(product,"faulty",quantity);}
    if (action==="restore") {
      verify(input.verified && input.remarks,"Confirm testing and approval and enter the test result.");
      delta(product,"faulty",-quantity); delta(product,"usable",quantity);
    }
    if (action==="reserve") {delta(product,"usable",-quantity); delta(product,"reserved",quantity);}
    if (action==="release") {delta(product,"reserved",-quantity); delta(product,"usable",quantity);}
    if (action==="receiveRepair") {delta(product,"repair",-quantity); delta(product,"faulty",quantity);}
    if (["repair","supplier","dispose"].includes(action)) {
      verify(input.bucket==="usable" || input.bucket==="faulty","Select the stock condition.");
      delta(product,input.bucket,-quantity);
      if (action==="repair") delta(product,"repair",quantity);
    }
  }
  const snapshots=entries.map((entry)=>{
    const item=inventory.find(({id})=>id===entry.product)!;
    const current=balance(item,entry.bucket,location);
    // A same-SKU exchange still needs the replacement in stock before removal.
    const needed=action==="replace"&&entry.product===product.id&&entry.bucket==="usable"?quantity:0;
    verify(current+entry.delta>=0 && current>=needed,`Insufficient ${entry.bucket} stock for ${entry.product} at this location.`);
    return current;
  });
  return {entries,units,date:input.date,quantity:input.quantity,reason:input.reason,version:createHash("sha256").update(JSON.stringify([input,entries,units,snapshots])).digest("hex")};
}

export function componentCommand(actor:Actor,form:FormData) {
  verify(canStartWorkspaceOperation(actor,"Components"),"Component movement access is required.");
  const mode=String(form.get("intent"));
  const input=inputFrom(form,mode==="draft");
  verify(!input.location&&mode==="draft"||canUseLocation(actor,input.location),"Movement location access is required.");
  verify(input.ownership!=="customer"||hasWorkspacePermission(actor,"Sensitive","Customer Information"),"Customer information access is required.");
  verify(mode!=="confirm"||canConfirmWorkspaceOperation(actor,"Components"),"Component confirmation access is required.");
  return transact(()=>{
    const db=initialize();
    const prior=db.prepare("SELECT state,owner_id FROM workspace_component_moves WHERE id=?").get(input.request);
    verify(!prior || prior.owner_id===actor.id,"This movement belongs to another user.");
    if (prior?.state==="posted" && mode==="confirm") return {saved:"posted" as const,id:input.request};
    verify(!prior || prior.state==="draft","This movement has already been finalized.");
    if (mode==="draft") {
      db.prepare(`INSERT INTO workspace_component_moves VALUES (?,'draft',?,?,?,'[]','[]',?,unixepoch(),NULL,NULL,NULL)
        ON CONFLICT(id) DO UPDATE SET date=excluded.date,location=excluded.location,input=excluded.input`)
        .run(input.request,input.date,input.location,JSON.stringify(input),actor.id);
      return {saved:"draft" as const,id:input.request};
    }
    verify(mode==="preview" || mode==="confirm","Choose a movement action.");
    const preview=plan(input);
    if(mode==="preview") return {preview};
    verify(form.get("version")===preview.version,"Stock or the movement changed. Preview the updated movement before confirming.");
    const recordedAt=Math.floor(Date.now()/1000);
    const update=db.prepare("UPDATE inventory_units SET source_fields=json_set(coalesce(source_fields,'{}'),?,?),updated_at=? WHERE token=?");
    const updateJob=preview.units.some((unit)=>unit.job) ? db.prepare(`
      UPDATE workspace_service_jobs SET device=json_set(device,?,?),version=version+1 WHERE id=?
    `) : undefined;
    for (const unit of preview.units) {
      if (unit.job) updateJob?.run(`$.current${unit.field}`,unit.after,unit.job);
      else update.run(`$.${unit.field}`,unit.after,recordedAt,unit.token);
    }
    db.prepare(`INSERT INTO workspace_component_moves VALUES (?,'posted',?,?,?,?,?,?,?,NULL,NULL,NULL)
      ON CONFLICT(id) DO UPDATE SET state='posted',date=excluded.date,location=excluded.location,input=excluded.input,
        entries=excluded.entries,units=excluded.units,recorded_at=excluded.recorded_at`)
      .run(input.request,input.date,input.location,JSON.stringify(input),JSON.stringify(preview.entries),JSON.stringify(preview.units),actor.id,recordedAt);
    return {saved:"posted" as const,id:input.request};
  });
}

export function reverseComponentMove(actor:Actor,id:string,reason:string,toDraft=false) {
  verify(actor.role==="Owner / Super Admin" && reason.trim() && reason.length<=500,"Owner access and a correction reason are required.");
  return transact(()=>{
    const db=initialize();
    const movements=componentMovements();
    const movement=movements.find((entry)=>entry.id===id);
    verify(movement?.state==="posted","This movement is unavailable for reversal.");
    const inventory=componentProducts();
    const laptops=componentLaptopOptions();
    for(const item of movement.entries) {
      const product=inventory.find(({id})=>id===item.product);
      verify(product && balance(product,item.bucket,movement.location)>=Math.max(0,item.delta),"Stock used by this movement is no longer available to reverse.");
    }
    const later = movements.filter((entry)=>entry.state==="posted" &&
      (entry.recorded_at>movement.recorded_at || entry.recorded_at===movement.recorded_at && entry.sequence>movement.sequence));
    verify(!later.some((entry)=>entry.units.some((other)=>movement.units.some((unit)=>
      unit.job ? other.job===unit.job : !other.job && unit.token===other.token))),
      "Reverse later component movements on this token first.");
    verify(!later.some((entry)=>entry.location===movement.location && entry.entries.some((affected)=>
      movement.entries.some((line)=>line.product===affected.product && line.bucket===affected.bucket))),
      "Reverse later movements on the affected stock first.");
    const customerJobs=movement.units.some((unit)=>unit.job)?componentCustomerJobs():[];
    for(const unit of movement.units) {
      if (unit.job) {
        const job=customerJobs.find(({id})=>id===unit.job);
        verify(job && job.location===movement.location && job[unit.field]===unit.after &&
          job.version>(unit.jobVersion??0),
          "The customer laptop or linked job changed after this movement.");
        continue;
      }
      const laptop=laptops.find(({token})=>token===unit.token);
      verify(laptop && laptop.location===movement.location && laptop[unit.field]===unit.after &&
        (!unit.status||laptop.status===unit.status) && (unit.updatedAt===undefined||laptop.updatedAt===movement.recorded_at),
        "A linked laptop changed after this movement.");
    }
    const restore=db.prepare("UPDATE inventory_units SET source_fields=json_set(coalesce(source_fields,'{}'),?,?),updated_at=? WHERE token=?");
    for(const unit of movement.units) {
      if (!unit.job) {
        restore.run(`$.${unit.field}`,unit.before,unit.updatedAt??movement.recorded_at,unit.token);
      } else if (unit.previouslyRecorded) {
        db.prepare("UPDATE workspace_service_jobs SET device=json_set(device,?,?),version=version+1 WHERE id=?")
          .run(`$.current${unit.field}`,unit.before,unit.job);
      } else {
        db.prepare("UPDATE workspace_service_jobs SET device=json_remove(device,?),version=version+1 WHERE id=?")
          .run(`$.current${unit.field}`,unit.job);
      }
    }
    db.prepare("UPDATE workspace_component_moves SET state='reversed',reversal_reason=?,reversed_at=unixepoch(),reversed_by=? WHERE id=?")
      .run(reason.trim(),actor.id,id);
    if (toDraft) {
      const request=randomUUID();
      db.prepare("INSERT INTO workspace_component_moves VALUES (?,'draft',?,?,?,'[]','[]',?,unixepoch(),NULL,NULL,NULL)")
        .run(request,movement.date,movement.location,JSON.stringify({...movement.input,request}),actor.id);
      return request;
    }
  });
}
