import {randomUUID} from "node:crypto";
import {staffDb,transact} from "../staff-db.mjs";
import {administrativeAudit} from "../workspace-policy.mjs";
import {ledgerDate} from "../account-ledger";
import {dateToday} from "../service-workflow";
import {addTerritory,assignments,contacts,fold,initializeB2B,mobile,phone,scopedGeography,scopeFor,territoryCoverage,type B2BActor,type Contact} from "./store";
import {b2bStates,categories,gridStatuses,type GridArea,type GridInput,type GridRow,type Territory} from "./options";

const localDate=new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Kolkata"});
const entryDate=(value:string)=>value.includes("T")?localDate.format(new Date(value)):value.slice(0,10);
const gridStatus=(row:Contact)=>row.interest==="Do Not Contact"?"Do Not Contact":
  ["Existing Buyer","Ready to Purchase"].includes(row.businessStatus)?row.businessStatus:
  ["Interested","Not Interested"].includes(row.interest)?row.interest:
  ["No Response","Not Contacted"].includes(row.contactStatus)?row.contactStatus:"";

export function gridWorkspace(actor:B2BActor,state:string) {
  const label=b2bStates.find(([id])=>id===state)?.[1];
  const geo=scopedGeography(actor);
  if(!label||!geo.some(row=>row.id===state&&row.level===0))return null;
  const db=staffDb();
  const entries=new Map((db.prepare("SELECT contact,entryDate,status FROM workspace_b2b_grid").all() as
    {contact:number;entryDate:string;status:string}[]).map(row=>[row.contact,row]));
  const linked=new Set((db.prepare("SELECT DISTINCT contact FROM workspace_b2b_sales").all() as {contact:number}[]).map(row=>row.contact));
  const coverage=new Map(territoryCoverage(actor,state).map(row=>[row.territory,row.status]));
  const plans=new Map((db.prepare("SELECT territory,position,neighbours FROM workspace_b2b_area_plan").all() as
    {territory:string;position:number;neighbours:string}[]).map(plan=>[plan.territory,plan]));
  const people=contacts(actor).filter(row=>row.state===state);
  const byArea=new Map<string,GridRow[]>();
  for(const row of people){
    const area=row.area??row.city;
    const group=byArea.get(area)??[];
    const entry=entries.get(row.id);
    const status=row.interest==="Do Not Contact"?"Do Not Contact":entry?.status??gridStatus(row);
    group.push({id:row.id,date:entry?.entryDate??entryDate(row.created),category:row.category,person:row.person,
      number:row.whatsapp||row.mobile,business:row.name,status,
      due:row.followUp??"",consent:row.consent,linkedSale:linked.has(row.id),invalidNumber:row.contactStatus==="Invalid Number"});
    byArea.set(area,group);
  }
  const districts=geo.filter(row=>row.parent===state).map(district=>{
    const areas:GridArea[]=geo.filter(place=>place.level>=2&&place.id.startsWith(district.id+"/")).map(place=>({
      id:place.id,name:place.name,plan:plans.get(place.id),covered:coverage.get(place.id)==="Covered",
      rows:(byArea.get(place.id)??[]).sort((a,b)=>b.date.localeCompare(a.date)||b.id-a.id),
    })).sort((a,b)=>(a.plan?.position??Number.MAX_SAFE_INTEGER)-(b.plan?.position??Number.MAX_SAFE_INTEGER));
    const rows=areas.flatMap(area=>area.rows);
    return {id:district.id,name:district.name,areas,rows,covered:areas.length>0&&areas.every(area=>area.covered)};
  });
  return {state,label,districts,primary:assignments().find(row=>row.territory===state&&row.primary)};
}
export type GridDistrict=NonNullable<ReturnType<typeof gridWorkspace>>["districts"][number];

function canEdit(actor:B2BActor,id:string) {
  const scope=scopeFor(actor);
  return scope===null||scope.some(territory=>id===territory||id.startsWith(territory+"/"));
}

export function editablePlace(actor:B2BActor,id:string,level?:number):Territory {
  const place=scopedGeography(actor).find(row=>row.id===id&&(level===undefined||row.level===level));
  if(!place||!canEdit(actor,id))throw new Error("This territory is outside your assignment.");
  return place;
}

export function addGridArea(actor:B2BActor,district:string,name:string,neighbours:string) {
  editablePlace(actor,district,1);
  const coverage=neighbours.trim();
  if(coverage.length>1000)throw new Error("Keep neighbouring areas within 1,000 characters.");
  return transact(()=>{
    const id=addTerritory(actor,district,name,"",true);
    if(coverage)staffDb().prepare(`
      INSERT INTO workspace_b2b_area_plan(territory,position,neighbours)
      SELECT ?,coalesce(max(p.position),0)+1,?
      FROM workspace_b2b_area_plan p JOIN workspace_b2b_geo g ON g.id=p.territory
      WHERE g.parent=?
    `).run(id,coverage,district);
    return id;
  });
}

export function saveGridRows(actor:B2BActor,areaId:string,inputs:GridInput[],contactId?:number) {
  const db=initializeB2B();
  if(!inputs.length||inputs.length>500||contactId&&inputs.length!==1)throw new Error("Save 1 to 500 contact rows at a time.");
  transact(()=>{
    const area=editablePlace(actor,areaId);
    if(area.level<2)throw new Error("Select an area to save contacts.");
    const city=area.level===2?area.id:area.parent!;
    const previous=contactId?contacts(actor).find(row=>row.id===contactId&&(row.area??row.city)===areaId):undefined;
    if(contactId&&!previous)throw new Error("Contact unavailable.");
    const existing=db.prepare(`SELECT c.id,c.mobile,c.data FROM workspace_b2b_contacts c
      WHERE c.id<>? AND NOT EXISTS(SELECT 1 FROM workspace_b2b_archived a WHERE a.contact=c.id)`).all(contactId??0) as {id:number;mobile:string;data:string}[];
    const known=new Set<string>();
    for(const entry of existing){
      const data=JSON.parse(entry.data) as Pick<Contact,"whatsapp"|"alternate">;
      for(const number of [entry.mobile,data.whatsapp,data.alternate])if(number)known.add(phone(number));
    }
    const assigned=assignments().find(row=>row.territory===areaId.split("/")[0]&&row.primary)?.employee??null;
    const now=new Date().toISOString();
    const currentNumber=previous?.whatsapp||previous?.mobile||"";
    for(const [index,input] of inputs.entries()){
      const date=input.date.trim()||dateToday(),due=input.due.trim();
      const person=input.person.trim().slice(0,160),business=input.business.trim().slice(0,160),number=phone(input.number.trim());
      const status=input.status||(previous?"":"Not Contacted");
      const error=(message:string)=>new Error((inputs.length>1?"Row "+(index+1)+": ":"")+message);
      if(!person&&!business&&!number)throw error("Enter a contact name, organization or number.");
      if(!ledgerDate(date)||due&&!ledgerDate(due))throw error("Enter a valid date.");
      if(!categories.some(category=>category===input.category)||Boolean(status)&&!gridStatuses.some(value=>value===status))throw error("Choose a valid category and interest status.");
      if(number&&!mobile(number)&&number!==currentNumber)throw error("Enter a valid 10-digit mobile number.");
      if(number&&number!==currentNumber&&known.has(number))throw error("This mobile number already belongs to a contact.");
      if(number)known.add(number);
      const outcome=!status&&previous?previous.contactStatus:previous?.contactStatus==="Invalid Number"&&currentNumber===number?"Invalid Number":
        status==="No Response"?"No Response":status==="Not Contacted"?"Not Contacted":"Contacted";
      const interest=!status&&previous?previous.interest:["Interested","Not Interested","Do Not Contact"].includes(status)?status:status==="Ready to Purchase"?"Interested":"Not Yet Known";
      const businessStatus=!status&&previous?previous.businessStatus:["Ready to Purchase","Existing Buyer"].includes(status)?status:previous?.businessStatus==="Existing Buyer"?"Existing Buyer":"New Lead";
      const original=previous?db.prepare("SELECT data FROM workspace_b2b_contacts WHERE id=?").get(previous.id)?.data:undefined;
      const prior=original?JSON.parse(String(original)):{};
      const mainNumber=previous?.whatsapp?previous.mobile:number;
      const data=JSON.stringify({...prior,name:business,person,mobile:mainNumber,whatsapp:previous?.whatsapp?number:"",alternate:previous?.alternate??"",
        consent:input.consent&&status!=="Do Not Contact"});
      const id=previous?.id??Number(db.prepare(`INSERT INTO workspace_b2b_contacts(category,city,area,assigned,mobile,identity,data,contactStatus,interest,businessStatus,created,creator)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run(input.category,city,area.level===3?areaId:null,assigned,mainNumber,randomUUID(),data,outcome,interest,businessStatus,now,actor.id).lastInsertRowid);
      if(previous)db.prepare("UPDATE workspace_b2b_contacts SET category=?,mobile=?,data=?,contactStatus=?,interest=?,businessStatus=? WHERE id=?")
        .run(input.category,mainNumber,data,outcome,interest,businessStatus,id);
      db.prepare(`INSERT INTO workspace_b2b_grid VALUES(?,?,?,?,?) ON CONFLICT(contact) DO UPDATE
        SET entryDate=excluded.entryDate,status=excluded.status,updatedAt=excluded.updatedAt,updatedBy=excluded.updatedBy`).run(id,date,status,now,actor.id);
      if(due!==(previous?.followUp??"")){
        db.prepare("UPDATE workspace_b2b_followups SET done=? WHERE contact=? AND done IS NULL").run(now,id);
        if(due)db.prepare(`INSERT INTO workspace_b2b_followups(contact,actor,created,due,purpose) VALUES(?,?,?,?,?)`).run(id,actor.id,now,due,"Callback");
      }
    }
  });
}

export function removeGridRow(actor:B2BActor,areaId:string,id:number){
  const db=initializeB2B();
  transact(()=>{
    editablePlace(actor,areaId);
    if(!contacts(actor).some(row=>row.id===id&&(row.area??row.city)===areaId))throw new Error("Contact unavailable.");
    db.prepare("INSERT INTO workspace_b2b_archived VALUES(?,?,?)").run(id,actor.id,new Date().toISOString());
  });
}

export function renameGridArea(actor:B2BActor,id:string,name:string){
  const db=initializeB2B();
  transact(()=>{
    const place=editablePlace(actor,id);
    if(place.level<2||!fold(name))throw new Error("Enter an area name.");
    const district=id.split("/").slice(0,2).join("/");
    if(scopedGeography(actor).some(row=>row.id!==id&&row.id.startsWith(district+"/")&&fold(row.name)===fold(name)))
      throw new Error("This area already exists in the district.");
    db.prepare("UPDATE workspace_b2b_geo SET name=? WHERE id=?").run(name,id);
  });
}

export function deleteGridArea(actor:B2BActor,id:string){
  const db=initializeB2B();
  transact(()=>{
    const place=editablePlace(actor,id);
    if(place.level<2)throw new Error("Select an area to delete.");
    const prefix=id+"/";
    const contact=db.prepare(`
      SELECT 1 FROM workspace_b2b_contacts c
      WHERE (coalesce(c.area,c.city)=? OR instr(coalesce(c.area,c.city),?)=1)
      AND NOT EXISTS(SELECT 1 FROM workspace_b2b_archived a WHERE a.contact=c.id)
      LIMIT 1
    `).get(id,prefix);
    if(contact)throw new Error("Delete the contacts in this area first. Then you can delete the area.");
    db.prepare("DELETE FROM workspace_b2b_coverage WHERE territory=? OR instr(territory,?)=1").run(id,prefix);
    administrativeAudit(actor.id,"B2B Management","Delete area",id,{name:place.name},null);
  });
}
