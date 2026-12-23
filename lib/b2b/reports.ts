import {staffDb} from "../staff-db.mjs";
import {policyTable} from "../workspace-policy.mjs";
import {contacts,type B2BActor,type Contact} from "./store";

export type B2BSale = {id:number;contact:number;date:string;seller:number;total:number;received:number;outstanding:number;units:number};
export function b2bSales(visible:Contact[]) {
  if(!visible.length||!policyTable("workspace_sales"))return [] as B2BSale[];
  return staffDb().prepare(`SELECT s.id,b.contact,s.sold_on AS date,s.seller_id AS seller,s.total,s.received,s.outstanding,
    (SELECT coalesce(sum(quantity),0) FROM workspace_sale_lines WHERE sale_id=s.id) AS units
    FROM workspace_b2b_sales b JOIN workspace_sales s ON s.id=b.sale
    WHERE b.contact IN (SELECT value FROM json_each(?))
    ${policyTable("workspace_sale_voids") ? "AND NOT EXISTS (SELECT 1 FROM workspace_sale_voids v WHERE v.sale_id=s.id)" : ""}
    ORDER BY date DESC,s.id DESC`).all(JSON.stringify(visible.map(c=>c.id))) as B2BSale[];
}

export function outstandingReport(actor:B2BActor){
  const people=contacts(actor,true);
  const byId=new Map(people.map(row=>[row.id,row]));
  const rupees=(paise:number)=>new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR"}).format(paise/100);
  const sales=b2bSales(people).filter(row=>row.outstanding>0);
  const lines=new Map<number,{token:string;quantity:number;price:number;model:string|null;configuration:string|null}[]>();
  if(sales.length){
    const rows=staffDb().prepare(`SELECT sale_id AS sale,stock_id AS token,quantity,unit_price AS price,
      json_extract(snapshot,'$.name') AS model,json_extract(snapshot,'$.configuration') AS configuration
      FROM workspace_sale_lines WHERE sale_id IN (SELECT value FROM json_each(?)) ORDER BY line`).all(JSON.stringify(sales.map(row=>row.id))) as
      {sale:number;token:string;quantity:number;price:number;model:string|null;configuration:string|null}[];
    for(const row of rows){
      const group=lines.get(row.sale)??[];
      group.push(row);
      lines.set(row.sale,group);
    }
  }
  return {
    columns:["Date","Sale ID","Customer","Category","Model","Configuration","Token / Product ID","Quantity","Unit Price","Total Amount","Received Amount","Outstanding"],
    rows:sales.flatMap(row=>{
      const person=byId.get(row.contact)!;
      return (lines.get(row.id)??[null]).map(line=>[row.date,row.id,person.name,person.category,line?.model??"",line?.configuration??"",
        line?.token??"",line?.quantity??row.units,line?rupees(line.price):"",rupees(row.total),rupees(row.received),rupees(row.outstanding)]);
    }),
  };
}
