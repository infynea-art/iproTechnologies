import { createHash } from "node:crypto";
import { staffDb,transact } from "./staff-db.mjs";
import { administrativeAudit,policyTable } from "./workspace-policy.mjs";
import { transferLocation,stockTransferReferences } from "./stock-transfers.mjs";
import { inventoryUnits,inventoryUrl } from "./workspace-inventory";
import { reconciliationIssues } from "./workspace-admin-read";
import { recordRemarks,recordSection,recordSheet } from "./record-display";
import { salePaymentAccounts } from "./workspace-sales.mjs";
import { displayDate,parseDisplayDate } from "./date-format";

type Fields=Record<string,string>;
type RecordKey={batch:string;sheet:string;row:number};
type RecordRow=RecordKey&{kind:string;normalized:string};
type Issue={key:string;area:string;reference:string;token:string;message:string;href:string;displayReference?:string};
export const dataChecksPath="/admin/administration?section=data-checks";
export const dataCheckSheet=recordSheet;
const supported=new Set(["INOUT","INOUT - Other","Sale Payments"]);
const dateField=(field:string)=>["Date","Payment Date","Receipt Date"].includes(field);
const moneyFields=new Set(["Sold Amount","Recorded Received","Outstanding Reference","Actual Amount (INR)"]);
export const workspaceCheckDate=(value:string)=>parseDisplayDate(displayDate(value));
const validAmount=(value:string)=>/^\d{1,9}(?:\.\d{1,2})?$/.test(value.replace(/[₹,\s]/g,""));
export const workspaceCheckAccountNames=()=>[...new Set(salePaymentAccounts(true).map((account)=>account.name))].sort((a,b)=>a.localeCompare(b));
const normalize=(value:unknown)=>String(value??"").trim();
const present=(value:unknown)=>!["","-","—","n/a","not recorded","unverified"].includes(normalize(value).toLowerCase());
const fields=(value:string):Fields=>Object.fromEntries(Object.entries(JSON.parse(value)).map(([key,value])=>[key,normalize(value)]));
const hash=(value:string)=>createHash("sha256").update(value).digest("hex");
export const workspaceRecordLink=({batch,sheet,row}:RecordKey)=>dataChecksPath+"&"+new URLSearchParams({batch,kind:recordSection(sheet),row:String(row)});
const lookup=`SELECT r.batch_id AS batch,r.sheet,r.source_row AS row,r.kind,r.normalized FROM workspace_import_rows r
  JOIN workspace_import_batches b ON b.id=r.batch_id WHERE b.approved_at IS NOT NULL AND
  ((r.kind='history' AND r.sheet IN ('INOUT','INOUT - Other')) OR (r.kind='reference' AND r.sheet='Sale Payments'))`;
function rowType(row:RecordRow,data:Fields) {
  if(row.sheet==="Sale Payments")return "Payment";
  const action=data["IN / OUT"]||data.Action||"";
  if(/return|replac|disposition|revers|void/i.test(action))return "";
  if(/sale|stock out|^out$/i.test(action)||data["To Location"]==="SOLD")return "Sale";
  if(/move|transfer/i.test(action))return "Move";
  if(/stock in|^in$/i.test(action))return "Stock IN";
  return "";
}
function definition(area:string,sheet:string) {
  const token=sheet==="INOUT - Other"?"Product ID":"Token NO.";
  if(area==="Payment")return ["Payment Date","Receiving Account","Actual Amount (INR)","Remarks"];
  if(area==="Sale")return ["Date",token,"Brand","Model","From Location","Customer Name","Phone Number","Sold Amount","Outstanding Reference","Remarks"];
  if(area==="Move")return ["Date","Receipt Date",token,"From Location","To Location","Remarks"];
  return ["Date",token,"To Location","Category","Quantity","Remarks"];
}
function loaded(row:RecordRow) {
  const values=fields(row.normalized);
  const area=rowType(row,values);
  return area?{row,values,area,version:hash(row.normalized),editable:definition(area,row.sheet),
    reference:values.Reference||values["Sale Ref"]||values["Transaction Reference"]||""}:undefined;
}
export function workspaceCheckRecord(key:RecordKey) {
  if(!supported.has(key.sheet)||!Number.isSafeInteger(key.row)||key.row<1||!policyTable("workspace_import_rows")||!policyTable("workspace_import_batches"))return;
  const row=staffDb().prepare(lookup+" AND r.batch_id=? AND r.sheet=? AND r.source_row=?").get(key.batch,key.sheet,key.row) as RecordRow|undefined;
  if(row)return loaded(row);
}
export function saveWorkspaceCheckRecord(actor:{id:number;role:string},key:RecordKey,form:FormData) {
  if(actor.role!=="Owner / Super Admin")return false;
  const why=normalize(form.get("reason"));
  if(!why||why.length>500)return false;
  return transact(()=>{
    const record=workspaceCheckRecord(key);
    if(!record||record.version!==form.get("version"))return false;
    const before:Fields={},after:Fields={}, next=JSON.parse(record.row.normalized) as Record<string,unknown>;
    for(const field of record.editable) {
      if(!form.has(field))continue;
      let value=normalize(form.get(field));
      if(value===(field==="Remarks"?recordRemarks(record.values[field]):record.values[field]??""))continue;
      if(value.length>(field==="Remarks"?2000:180))return false;
      if(value&&dateField(field)) {
        value=workspaceCheckDate(value);
        if(!value)return false;
        if(value===workspaceCheckDate(record.values[field]??""))continue;
      }
      if(value&&moneyFields.has(field)) {
        if(!validAmount(value))return false;
        value=value.replace(/[₹,\s]/g,"");
      }
      if(value&&field==="Receiving Account"&&!workspaceCheckAccountNames().includes(value))return false;
      if(value&&field==="Quantity"&&!/^\d{1,6}$/.test(value))return false;
      if(value&&field.endsWith(" Location")&&value!==record.values[field]) {
        value=transferLocation(value);
        if(!value)return false;
      }
      if(value&&field==="Token NO."&&value!==record.values[field]) {
        const known=staffDb().prepare("SELECT 1 FROM inventory_units WHERE token=? COLLATE NOCASE");
        if(!value.split(/[,;\n]/).map((token)=>token.trim()).every((token)=>token&&known.get(token)))return false;
      }
      if(value===(record.values[field]??""))continue;
      before[field]=record.values[field]??"";
      after[field]=value;
      next[field]=value;
    }
    if(record.area==="Payment"&&form.get("verifyPaymentDate")==="on"&&workspaceCheckDate(String(next["Payment Date"]??""))) {
      before["Payment Date Verified"]=record.values["Payment Date Verified"]??"";
      after["Payment Date Verified"]="Yes";
      next["Payment Date Verified"]="Yes";
    }
    if(!Object.keys(after).length)return true;
    staffDb().prepare("UPDATE workspace_import_rows SET normalized=? WHERE batch_id=? AND sheet=? AND source_row=?")
      .run(JSON.stringify(next),key.batch,key.sheet,key.row);
    administrativeAudit(actor.id,"Data Checks","Correct "+record.area.toLowerCase()+" details",record.reference,before,after,why);
    return true;
  });
}

export function workspaceDataChecks():Issue[] {
  const db=staffDb(),units=inventoryUnits();
  const issues:Issue[]=reconciliationIssues().map((issue)=>({key:issue.key,area:"Reconciliation",reference:issue.record,token:issue.record,
    message:[issue.type,issue.detail].filter(Boolean).join(" · "),href:issue.href}));
  for(const unit of units) {
    if(unit.status==="Sold"||unit.status==="Receipt voided")continue;
    const absent=Object.entries({Brand:unit.brand,Model:unit.model,"Serial number":unit.serial,Processor:unit.processor,RAM:unit.fields.RAM,
      SSD:unit.fields.SSD,Condition:unit.condition}).filter(([,value])=>!present(value)).map(([key])=>key);
    if(absent.length)issues.push({key:"laptop:"+unit.token,area:"Inventory",reference:"Token "+unit.token,token:unit.token,
      message:"Missing "+absent.join(", "),href:inventoryUrl({token:unit.token,...(unit.status==="In Transit"?{}:{edit:"details"})})});
    if(!unit.location&&unit.status!=="In Transit")issues.push({key:"site:"+unit.token,area:"Inventory",reference:"Token "+unit.token,
      token:unit.token,message:"Missing stock location",href:inventoryUrl({token:unit.token})});
  }
  if(policyTable("workspace_import_rows")&&policyTable("workspace_import_batches")) {
    const records=(db.prepare(lookup).all() as RecordRow[]).flatMap((row)=>{
      const record=loaded(row);
      return record?[record]:[];
    });
    const related=new Map(records.filter(({area})=>area==="Sale").map((record)=>[record.row.batch+":"+record.reference,record.values["Token NO."]||record.values["Product ID"]]));
    for(const r of records) {
      const {row}=r;
      const f=r.values;
      const required=r.area==="Sale"?["Date","From Location","Customer Name","Sold Amount",...(row.sheet==="INOUT"?["Token NO.","Brand","Model"]:["Product ID","Model"])]:
        r.area==="Payment"?["Payment Date","Receiving Account","Actual Amount (INR)"]:
        r.area==="Move"?["Date","From Location",...((f["IN / OUT"]||f.Action)==="Service Move"?[]:["To Location"]),row.sheet==="INOUT"?"Token NO.":"Product ID"]:
        [row.sheet==="INOUT"?"Token NO.":"Product ID","Date","To Location"];
      const missing=required.filter((field)=>!present(f[field]));
      const invalid=required.filter((field)=>present(f[field])&&
        (dateField(field)&&!workspaceCheckDate(f[field])||moneyFields.has(field)&&!validAmount(f[field])));
      const remarks=f.Remarks||"";
      const verification=[
        r.area==="Move"&&!workspaceCheckDate(f["Receipt Date"]||"")&&/receipt date (?:unknown|not recorded)/i.test(remarks)?"Verify receipt date":"",
        r.area==="Payment"&&f["Payment Date Verified"]!=="Yes"&&/separate payment date not recorded/i.test(remarks)?"Verify payment date":"",
      ].filter(Boolean);
      const labels:Record<string,string>={"Token NO.":"Token","From Location":r.area==="Sale"?"Location":"From location","Sold Amount":"Sale amount"};
      const showField=(field:string)=>labels[field]??field;
      const messages=[missing.length?"Missing "+missing.map(showField).join(", "):"",
        invalid.length?"Invalid "+invalid.map(showField).join(", "):"",...verification].filter(Boolean);
      if(!messages.length)continue;
      issues.push({key:[row.batch,row.sheet,row.row].join(":"),area:r.area,reference:r.reference,displayReference:[r.area,displayDate(f.Date||f["Payment Date"])].filter(Boolean).join(" · "),token:f["Token NO."]||f["Product ID"]||related.get(row.batch+":"+r.reference)||"",
        message:messages.join(" · "),href:workspaceRecordLink(row)});
    }
  }
  if(policyTable("workspace_sales")) {
    const active=policyTable("workspace_sale_voids")?"WHERE NOT EXISTS (SELECT 1 FROM workspace_sale_voids v WHERE v.sale_id=s.id)":"";
    const items=policyTable("workspace_sale_lines")?"(SELECT count(*) FROM workspace_sale_lines l WHERE l.sale_id=s.id)":"NULL";
    const rows=db.prepare(`SELECT s.id,s.sold_on,s.location,s.outstanding,s.expected_on,json_extract(s.customer_snapshot,'$.name') AS customer,
      ${items} AS items FROM workspace_sales s ${active}`).all() as {id:number;sold_on:string;location:string;outstanding:number;expected_on:string;customer:string;items:number|null}[];
    for(const sale of rows) {
      const missing=Object.entries({"Sale date":sale.sold_on,Location:sale.location,Customer:sale.customer,
        ...(sale.outstanding>0?{"Payment date":sale.expected_on}:{})}).filter(([,value])=>!present(value)).map(([key])=>key);
      if(sale.items===0)missing.push("Sale items");
      if(missing.length)issues.push({key:"sale:"+sale.id,area:"Sale",reference:"SALE-"+sale.id,token:"",message:"Missing "+missing.join(", "),href:"/admin/sales/"+sale.id});
    }
  }
  if(policyTable("workspace_transfers")) {
    const refs=stockTransferReferences();
    const moves=db.prepare("SELECT id,source,destination,departed_on,status FROM workspace_transfers").all() as {
      id:number;source:string;destination:string;departed_on:string;status:string;
    }[];
    for(const move of moves) {
      const missing=[!move.source?"From location":"",!move.destination?"To location":"",!move.departed_on?"Move date":""].filter(Boolean);
      const message=[missing.length?"Missing "+missing.join(", "):"",move.status==="Discrepancy"?"Received stock differs from dispatched stock":""].filter(Boolean).join(" · ");
      if(message)issues.push({key:"move:"+move.id,area:"Move",reference:refs.get(move.id)||String(move.id),token:"",message,
        href:"/admin/transfers/"+move.id});
    }
  }
  return issues;
}
