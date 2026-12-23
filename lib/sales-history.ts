import { operationDate } from "./date-format";
import { operationNumber } from "./operation-references";
import { staffDb } from "./staff-db.mjs";
import { saleTableExists } from "./workspace-sales.mjs";
import { saleRows } from "./reports/operations";
import { recordedSales } from "./recorded-sales";

export type HistorySale={id:string;href:string;reference:string;date:string;customer:string;phone:string;tokens:string[];
  brands:string[];models:string[];location:string;total:number|null;received:number|null;outstanding:number|null;employee:string;status:string};
const str=(value:unknown)=>typeof value==="string"?value.trim():"";
const paise=(value:unknown)=>typeof value==="number"?value:null;
const paymentStatus=(received:number|null,due:number|null)=>due===null?"Not recorded":due===0?"Paid":received===null?"Outstanding":received>0?"Partially paid":"Unpaid";
const add=(items:string[],item:string)=>{if(item&&!items.some((current)=>current.toLowerCase()===item.toLowerCase()))items.push(item);};

export function salesHistoryRows() {
  const db=staffDb();
  const active=new Map<string,{request:string;phone:string;refunded:number;received:number;outstanding:number;total:number}>();
  if(saleTableExists("workspace_sales")) {
    const refunded=saleTableExists("workspace_replacements")?`coalesce((SELECT sum(credit-applied) FROM workspace_replacements
       WHERE original_sale_id=s.id AND refund_account_id IS NOT NULL),0)`:"0";
    for(const row of db.prepare(`SELECT s.id,json_extract(s.customer_snapshot,'$.phone') AS phone,
      s.request_id, ${refunded} AS refunded,s.received,s.outstanding,s.total FROM workspace_sales s`).all()) {
      active.set("/admin/sales/"+row.id,{request:str(row.request_id),phone:str(row.phone),refunded:Number(row.refunded),received:Number(row.received),
        outstanding:Number(row.outstanding),total:Number(row.total)});
    }
  }
  const grouped=new Map<string,HistorySale>();
  for(const line of saleRows("")) {
    if (line.key.startsWith("workbook:") || line.key.startsWith("legacy:")) continue;
    const native=line.href?active.get(line.href):undefined;
    const id=native?line.href!:line.key;
    const date=operationDate(str(line.date)),brand=str(line.brand),model=str(line.model);
    const item=str(line.token);
    const previous=grouped.get(id);
    if(previous) {
      add(previous.tokens,item);add(previous.models,model);add(previous.brands,brand);
      continue;
    }
    const reference=str(line.reference);
    const received=native?.received??paise(line.received);
    const outstanding=native?.outstanding??paise(line.outstanding);
    const total=paise(line.total)??native?.total??null;
    grouped.set(id,{id,reference,date,customer:str(line.customer),phone:native?.phone||"",
      href:line.href??"/admin/inventory?token="+encodeURIComponent(item),
      tokens:item?[item]:[],brands:brand?[brand]:[],models:model?[model]:[],location:str(line.location),employee:str(line.employee)==="Workbook"?"":str(line.employee),
      total:native?.total??total,received,outstanding,status:native?.refunded?"Refunded":paymentStatus(received,outstanding)});
  }
  const materialized = new Map([...active].map(([href,sale]) => [sale.request,href]));
  for (const sale of recordedSales()) {
    const nativeHref = materialized.get(`import-${sale.batch}-${sale.sheet}-${sale.row}`);
    if (nativeHref && grouped.has(nativeHref)) grouped.delete(nativeHref);
    if (sale.nativeId && grouped.has("/admin/sales/"+sale.nativeId)) continue;
    const {href,date,customer,phone,location,total,received,outstanding,employee,status} = sale;
    grouped.set(href,{id:href,href,reference:"",date,customer,phone,location,total,received,outstanding,employee,status,
      tokens:[...new Set(sale.lines.map(line=>line.stockId).filter(Boolean))],
      brands:[...new Set(sale.lines.map(line=>line.brand).filter(Boolean))],
      models:[...new Set(sale.lines.map(line=>line.model).filter(Boolean))]});
  }
  const postedId=(href:string)=>{
    const sale=active.get(href);
    return sale&&!sale.request.startsWith("import-")?Number(href.split("/").at(-1)):0;
  };
  const historical=[...grouped.values()].filter(sale=>!postedId(sale.href)).sort((a,b)=>
    Number(Boolean(a.date))-Number(Boolean(b.date))||a.date.localeCompare(b.date)||
    a.reference.localeCompare(b.reference,"en",{numeric:true})||a.href.localeCompare(b.href,"en",{numeric:true}));
  const posted=[...active.keys()].filter(href=>postedId(href)).sort((a,b)=>postedId(a)-postedId(b));
  return [
    ...historical.map((sale,index)=>({...sale,reference:operationNumber("Sale",index+1)})),
    ...posted.flatMap((href,index)=>{
      const sale=grouped.get(href);
      return sale?[{...sale,reference:operationNumber("Sale",historical.length+index+1)}]:[];
    }),
  ].reverse();
}

export function saleDisplayReference(href:string, history = salesHistoryRows()) {
  return history.find(sale => sale.href === href)?.reference ?? "";
}
