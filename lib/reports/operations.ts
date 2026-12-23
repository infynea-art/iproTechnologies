import { monitorSpecifications } from "../monitor-specifications.mjs";
import { activityLocation,activityTitle,transportMethodLabel } from "../record-display";
import { documentReferences } from "../workspace-policy.mjs";
import { staffDb } from "../staff-db.mjs";
import { saleSalespersonSql, replacementHistory,salePaymentAccounts,saleTableExists } from "../workspace-sales.mjs";
import { transferPurposeLabel } from "../stock-transfers.mjs";
import { quantityProducts,stockReceiptHistory } from "../quantity-receipts.mjs";
import { stockInReferences,stockOperationReferences } from "../operation-references";
import { inventoryEvents,inventoryUnits,inventoryUrl } from "../workspace-inventory";
import { listServiceJobs,effectiveEvents,serviceTotals,serviceIssues,paise } from "../workspace-service";
import { dateToday,type Job,type ServiceEvent } from "../service-workflow";
import { customerDirectory,customerLocation } from "../customer-details";
import { accountStatement,financeEntries,statementPeriod } from "../workspace-finance";
import { accountLabel } from "../../app/admin/administration/payments/statement-utils";
import type { ReportQuery,ReportRow } from "./types";

const rows=<T>(sql:string,...args:(string|number)[])=>staffDb().prepare(sql).all(...args) as T[];
function parse(value:string|undefined|null):Record<string,string> {
  return value?JSON.parse(value):{};
}
const sum=(values:number[])=>values.reduce((total,value)=>total+value,0);

type SaleLine={line:number;category:string;stock_id:string;quantity:number;unit_price:number;snapshot:string;sale_id:number};
type Sale={id:number;sold_on:string;location:string;total:number;received:number;outstanding:number;customer_snapshot:string;employee:string;request_id:string};

export function saleRows(filter:string):ReportRow[] {
  if(!saleTableExists("workspace_sales"))return filter==="upgrades"?[]:historicalSales();
  const sales=rows<Sale>(`SELECT s.*,${saleSalespersonSql()} AS employee FROM workspace_sales s JOIN workspace_users u ON u.id=s.seller_id
    WHERE NOT EXISTS(SELECT 1 FROM workspace_sale_voids v WHERE v.sale_id=s.id)`);
  const lines=new Map<number,SaleLine[]>();
  const units=new Map(inventoryUnits().map((unit)=>[unit.token,unit]));
  for(const line of rows<SaleLine>("SELECT * FROM workspace_sale_lines ORDER BY sale_id,line")) {
    const list=lines.get(line.sale_id)??[];list.push(line);lines.set(line.sale_id,list);
  }
  const monitors=new Map(quantityProducts().filter(product=>product.category==="Monitor").map(product=>[product.id,product.specifications]));
  const finance=financeEntries().filter((row)=>row.key.startsWith("sale-"));
  const paymentsBySale=new Map<number,typeof finance>();
  for(const payment of finance) {
    const id=Number(payment.key.split("-")[1]);
    const list=paymentsBySale.get(id)??[];list.push(payment);paymentsBySale.set(id,list);
  }
  const catalog=new Map(salePaymentAccounts(true).map((account)=>[account.id,accountLabel(account)]));
  const settlements=saleTableExists("workspace_replacements")?rows<{original_sale_id:number;replacement_sale_id:number|null;applied:number}>(
    "SELECT original_sale_id,replacement_sale_id,applied FROM workspace_replacements"):[];
  const returned=new Set(settlements.map(({original_sale_id})=>original_sale_id));
  if(saleTableExists("workspace_inventory_returns")&&rows<{name:string}>("SELECT name FROM pragma_table_info('workspace_inventory_returns')").some(({name})=>name==="sale_id")) {
    for(const row of rows<{sale_id:number}>("SELECT DISTINCT sale_id FROM workspace_inventory_returns WHERE sale_id IS NOT NULL"))returned.add(row.sale_id);
  }
  const replacements=new Map(settlements.filter(({replacement_sale_id})=>replacement_sale_id).map((entry)=>[entry.replacement_sale_id,entry.applied]));
  const active:ReportRow[]=sales.flatMap((sale)=>{
    const list=lines.get(sale.id)??[];
    const actual=paymentsBySale.get(sale.id)??[];
    const customer=parse(sale.customer_snapshot);
    const credit=replacements.get(sale.id)??0;
    const received=sum(actual.map((payment)=>payment.amount));
    const paymentAccount=[...new Set(actual.map(({account})=>catalog.get(account)).filter(Boolean))].join(" / ");
    const totalLine=sum(list.map((line)=>line.quantity*line.unit_price));
    let weight=0;
    return list.flatMap((line)=>{
      const snapshot=parse(line.snapshot);
      const weightBefore=weight;
      weight+=line.quantity*line.unit_price;
      const share=(value:number)=>totalLine?Math.round(value*weight/totalLine)-Math.round(value*weightBefore/totalLine):0;
      const unit=units.get(line.stock_id);
      const monitor=line.category==="Monitor"?monitorSpecifications({
        ...monitors.get(line.stock_id),
        Brand:snapshot.brand||monitors.get(line.stock_id)?.Brand||"",
        Model:snapshot.model||monitors.get(line.stock_id)?.Model||"",
      },snapshot.name??"",line.stock_id):undefined;
      const installedOn=snapshot.installedOn||(replacements.has(sale.id)?list.find(({category})=>category==="Laptop")?.stock_id:undefined);
      if(filter==="upgrades"&&(!["RAM","SSD"].includes(line.category)||!installedOn))return [];
      return [{
        key:sale.id+"-"+line.line,href:`/admin/sales/${sale.id}`,date:sale.sold_on,reference:`SALE-${sale.id}`,
        location:sale.location,employee:sale.employee,customer:customer.name,customerReference:customer.reference,
        token:line.stock_id,brand:monitor?.Brand??(snapshot.brand||unit?.brand),model:monitor?.Model??(snapshot.model||unit?.model||snapshot.name),
        configuration:line.category==="Monitor"?undefined:snapshot.configuration,category:line.category,quantity:line.quantity,installedToken:line.category!=="Laptop"?installedOn:undefined,
        total:share(sale.total),received:sale.request_id.startsWith("import-")?null:share(received),credit:share(credit),outstanding:share(sale.outstanding),
        paymentAccount,status:returned.has(sale.id)?"Returned sale":replacements.has(sale.id)?"Replacement sale":"Normal sale",
        links:{token:inventoryUrl(line.category==="Laptop"?{token:line.stock_id}:{product:line.stock_id}),
          installedToken:installedOn?inventoryUrl({token:installedOn}):undefined},
      }];
    });
  });
  return filter==="upgrades"?active:[...active,...historicalSales()];
}
function historicalSales():ReportRow[] {
  const units=inventoryUnits();
  const catalog=new Map(units.map((unit)=>[unit.token.toLowerCase(),unit]));
  const events=inventoryEvents(units,quantityProducts());
  const signature=(event:typeof events[number])=>[event.date,event.item.toLowerCase(),event.type].join("|");
  const seen=new Set(events.filter((event)=>!event.historical&&event.countsForAnalysis!==false).map(signature));
  return events.flatMap((event)=>{
    if(!event.historical||event.type!=="Stock OUT / Sale"||event.countsForAnalysis===false||seen.has(signature(event)))return [];
    seen.add(signature(event));
    const unit=catalog.get(event.item.toLowerCase());
    return [{key:event.key,href:event.href??event.itemHref,date:event.date,reference:"",model:unit?.model??event.itemName,
      brand:unit?.brand,token:event.item,category:event.category,configuration:[event.processor,event.ram,event.ssd].filter(Boolean).join(" / "),
      quantity:event.qty,location:event.from,employee:event.actor,total:event.amount===null?null:Math.round(event.amount*100),
      received:null,credit:null,outstanding:null,status:"Normal sale"}];
  });
}


export function transferRows(filter:string):ReportRow[] {
  if(!saleTableExists("workspace_transfers"))return [];
  const refs=stockOperationReferences();
  const lines=rows<{id:number;line:number;date:string;kind:string;token:string;category:string;source:string;destination:string;purpose:string;
    status:string;dispatch:string;receivedBy:string|null;received:number;sent:number;snapshot:string}>(`
    SELECT t.id,i.line,t.departed_on AS date,i.kind,i.stock_id AS token,i.category,t.source,t.destination,t.purpose,t.status,t.dispatch,
      i.received,i.sent,i.snapshot,(SELECT coalesce(json_extract(e.details,'$.receiver'),u.name)
        FROM workspace_transfer_events e LEFT JOIN workspace_users u ON u.id=e.user_id WHERE e.transfer_id=t.id AND e.type='Receive' ORDER BY e.id DESC LIMIT 1) AS receivedBy
    FROM workspace_transfers t JOIN workspace_transfer_items i ON i.transfer_id=t.id WHERE t.status<>'Cancelled'
  `);
  return lines.flatMap((line)=>{
    if(filter==="warehouse"&&!(line.source==="Warehouse"&&["Bangalore store","Chennai store"].includes(line.destination)))return [];
    if(filter==="stores"&&!(["Bangalore store","Chennai store"].includes(line.source)&&["Bangalore store","Chennai store"].includes(line.destination)&&line.source!==line.destination))return [];
    if(filter==="pending"&&!(line.sent>line.received))return [];
    if(filter==="service"&&!line.purpose.startsWith("Service"))return [];
    if(["In Transit","Received"].includes(filter)&&line.status!==filter)return [];
    const snapshot=JSON.parse(line.snapshot) as {name?:string;fields?:Record<string,string>};
    const dispatch=parse(line.dispatch);
    return [{key:line.id+"-"+line.line,href:`/admin/transfers/${line.id}`,date:line.date,reference:refs.get(`/admin/transfers/${line.id}`),
      token:line.token,model:snapshot.name||snapshot.fields?.Model,brand:snapshot.fields?.Brand,quantity:filter==="pending"?line.sent-line.received:line.sent,
      fromLocation:line.source,toLocation:line.destination,status:line.status,category:line.category,
      type:transferPurposeLabel(line.purpose,line.source,line.destination),method:[transportMethodLabel(dispatch.sentThrough),dispatch.carrier].filter(Boolean).join(" · "),
      employee:line.receivedBy,links:{token:inventoryUrl(line.kind==="laptop"?{token:line.token}:{product:line.token})}}];
  });
}

function serviceSource() {
  if(!saleTableExists("workspace_service_jobs"))return [];
  const jobs=listServiceJobs();
  const events=new Map<string,ServiceEvent[]>();
  for(const row of rows<{job_id:string;payload:string}>("SELECT job_id,payload FROM workspace_service_events ORDER BY rowid")) {
    const list=events.get(row.job_id)??[];list.push(JSON.parse(row.payload));events.set(row.job_id,list);
  }
  return jobs.map((job)=>({job,events:events.get(job.id)??[]}));
}

function serviceBase(job:Job):ReportRow {
  return {key:job.id,href:"/admin/service?"+new URLSearchParams({job:job.id,history:"1"}),reference:job.id,
    token:job.device.token||job.device.serial,customer:job.device.customer,model:job.device.model,brand:job.device.brand,
    date:job.intake.date,location:job.intake.location,type:job.kind,status:job.status,employee:job.intake.technician,
    links:{token:job.kind==="Internal Service"&&job.device.token?inventoryUrl({token:job.device.token}):undefined}};
}

export function serviceRows(filter:string):ReportRow[] {
  return serviceSource().flatMap<ReportRow>(({job,events})=>{
    const effective=effectiveEvents(events);
    const base=serviceBase(job);
    if(filter==="expense")return effective.filter((event)=>["work","send"].includes(event.action)&&paise(event.detail.cost)>0)
      .map((event)=>({...base,key:event.id,date:event.detail.date,cost:paise(event.detail.cost),employee:event.detail.technician||event.actor,work:event.detail.work||event.detail.provider}));
    if(filter==="parts")return effective.flatMap((event)=>(event.components??[]).map((part,index)=>({
      ...base,key:event.id+"-"+index,date:event.detail.date,model:part.name||part.product,category:part.action,quantity:part.quantity,reason:part.notes,
    })));
    if(filter==="outside")return effective.filter((event)=>event.action==="send"||event.action==="return")
      .map((event)=>({...base,key:event.id,date:event.detail.date,type:event.action==="send"?"Sent to provider":"Returned from provider",
        fromLocation:job.intake.location,toLocation:event.detail.provider||event.detail.custodian,quantity:1,employee:event.actor}));
    if(filter==="customer"&&job.kind==="Internal Service")return [];
    if(filter==="qc"&&!/\bqc\b/i.test(job.status))return [];
    if(filter&&!["customer","qc"].includes(filter)&&job.kind!==filter&&job.status!==filter&&
      !(filter==="Under Service"&&/service|progress/i.test(job.status)&&!/done|outside/i.test(job.status))&&
      !(filter==="Awaiting Customer Approval"&&job.status==="Awaiting Approval"))return [];
    const totals=serviceTotals(events);
    const issues=serviceIssues(job,events);
    return [{...base,reason:[...new Set([job.intake.problem,...issues.map((issue)=>issue.problem)].filter(Boolean))].join(" · "),
      work:effective.filter((event)=>event.action==="work"||event.action==="complete").map((event)=>event.detail.work).filter(Boolean).join(" · "),
      parts:effective.flatMap((event)=>(event.components??[]).map((part)=>part.name||part.product)).join(" · "),
      cost:totals.cost,charges:totals.bill?totals.total:null,outstanding:totals.bill?totals.balance:null}];
  });
}

export function financeRows(filter:string):ReportRow[] {
  const accounts=new Map(salePaymentAccounts(true).map((account)=>[account.id,accountLabel(account)]));
  return financeEntries().filter((entry)=>{
    if(entry.kind==="opening")return false;
    if(filter==="in")return entry.kind!=="transfer"&&entry.kind!=="closing"&&entry.amount>0;
    if(filter==="out")return entry.kind!=="transfer"&&entry.amount<0;
    if(filter==="service")return entry.key.startsWith("service-");
    if(filter==="supplier")return entry.key.startsWith("purchase-")||/supplier/i.test(entry.label);
    return !filter||entry.kind===filter;
  }).map((entry)=>({
    key:entry.key,href:entry.href||`/admin/administration/payments/${entry.account}?module=finance&month=${entry.date.slice(0,7)}`,date:entry.date,
    type:entry.label,reference:entry.reference,customer:entry.party,description:entry.description,location:entry.location,
    paymentAccount:accounts.get(entry.account),destinationAccount:entry.destination?accounts.get(entry.destination):undefined,
    received:entry.kind!=="transfer"&&entry.kind!=="closing"?Math.max(0,entry.amount):null,
    outgoing:entry.kind!=="transfer"&&entry.kind!=="closing"?Math.max(0,-entry.amount):null,
    amount:entry.kind==="transfer"||entry.kind==="closing"?entry.amount:undefined,
    difference:entry.expected!==undefined?entry.amount-entry.expected:undefined,
  }));
}

export function statementRows(query:ReportQuery,monthly:boolean,individual=false):ReportRow[] {
  const entries=financeEntries();
  const accounts=salePaymentAccounts(true).filter((account)=>account.active||entries.some((row)=>row.account===account.id||row.destination===account.id));
  const to=query.to||dateToday();
  const from=query.from||"";
  return accounts.flatMap<ReportRow>((account)=>{
    const label=accountLabel(account);
    if(individual&&!query.paymentAccount||query.paymentAccount&&query.paymentAccount!==label)return [];
    const source=`/admin/administration/payments/${account.id}?module=finance`;
    if(monthly) {
      const months=new Set(entries.filter((entry)=>entry.account===account.id||entry.destination===account.id).map((entry)=>entry.date.slice(0,7)));
      months.add(to.slice(0,7));
      return [...months].filter((month)=>/^\d{4}-(0[1-9]|1[0-2])$/.test(month)).map((month)=>{
        const period=statementPeriod(month,"","","");
        const statement=accountStatement(entries,account.id,period.from,period.to);
        return {key:account.id+"-"+month,href:source+"&month="+month,date:period.from,month,paymentAccount:label,
          opening:statement.opening,received:statement.incoming,outgoing:statement.outgoing,closing:statement.balance};
      });
    }
    const statement=accountStatement(entries,account.id,from,to);
    const lines=statement.rows.map((row)=>({key:account.id+"-"+row.key,href:row.href||source,date:row.date,
      reference:row.reference,paymentAccount:label,type:row.label,description:row.description,location:row.location,received:row.inAmount,
      outgoing:row.outAmount,running:row.balance,index:row.index}));
    return [{key:`opening-${account.id}`,href:source,date:from,paymentAccount:label,type:"Opening Balance",
      running:statement.opening,index:0},...lines];
  });
}

export function returnRows(filter:string):ReportRow[] {
  const units=new Map(inventoryUnits().map((unit)=>[unit.token,unit]));
  const settlements=new Map((saleTableExists("workspace_replacements")?rows<{id:number;reason:string;location:string;credit:number;applied:number}>(
    "SELECT id,reason,location,credit,applied FROM workspace_replacements"):[]).map((row)=>[row.id,row]));
  const legacy=new Map((saleTableExists("workspace_inventory_returns")?rows<{id:number;location:string;reason:string}>(
    "SELECT id,location,reason FROM workspace_inventory_returns"):[]).map((row)=>[row.id,row]));
  const actual=new Map<number,number>();
  for(const entry of financeEntries())if(entry.key.startsWith("sale-")) {
    const sale=Number(entry.key.split("-")[1]);actual.set(sale,(actual.get(sale)??0)+entry.amount);
  }
  const sales=new Map((saleTableExists("workspace_sales")?rows<{id:number;total:number}>("SELECT id,total FROM workspace_sales"):[]).map((row)=>[row.id,row.total]));
  const references=new Map([...documentReferences("replacement"),...documentReferences("refund")]);
  return replacementHistory(-1,0).flatMap((row)=>{
    if(filter==="replacement"&&!row.replacement_token||filter==="return"&&row.replacement_token||filter==="refund"&&!row.refund)return [];
    const extended=row.source==="settlement"?settlements.get(row.id):legacy.get(row.id);
    const settlement=row.source==="settlement"?settlements.get(row.id):undefined;
    const unit=units.get(row.token);
    const newAmount=row.replacement_sale_id?sales.get(row.replacement_sale_id):undefined;
    return [{key:row.source+"-"+row.id,href:row.original_sale_id?`/admin/sales/${row.original_sale_id}?tab=returns`:inventoryUrl({token:row.token}),
      reference:(row.request?references.get(row.request):undefined)??(row.source==="settlement"?"RET-":"RETURN-")+row.id,date:row.occurred_on,customer:row.customer,token:row.token,replacement:row.replacement_token,
      original:row.original_sale_id?`SALE-${row.original_sale_id}`:undefined,model:unit?.model,brand:unit?.brand,reason:extended?.reason,location:extended?.location,
      credit:settlement?.credit, total:newAmount, received:row.replacement_sale_id?actual.get(row.replacement_sale_id)??0:undefined,
      refund:row.refund,paymentAccount:row.refund_account,
      links:{token:inventoryUrl({token:row.token}),replacement:row.replacement_token?inventoryUrl({token:row.replacement_token}):undefined}}];
  });
}

export function purchaseRows():ReportRow[] {
  const numbers=stockInReferences();
  const suppliers=new Map((saleTableExists("workspace_laptop_receipts")?rows<{id:string;supplier:string;cost_paise:number|null}>(
    "SELECT id,supplier,cost_paise FROM workspace_laptop_receipts"):[]).map((row)=>[row.id,row]));
  const payments=new Map((saleTableExists("workspace_purchase_payments")?rows<{receipt_id:string;amount:number}>(
    "SELECT receipt_id,amount FROM workspace_purchase_payments WHERE reversed_on IS NULL"):[]).map((row)=>[row.receipt_id,row.amount]));
  return (stockReceiptHistory(-1) as {id:string;date:string;location:string;model:string;brand?:string;quantity:number;author:string;category:string;product:string|null;first:number|null;last:number|null}[])
    .map((row)=>{
      const supplier=suppliers.get(row.id);
      return {key:row.id,href:`/admin/stock/in/${row.id}`,date:row.date,reference:numbers.get(`/admin/stock/in/${row.id}`),supplier:supplier?.supplier,
        model:row.model,brand:row.brand,location:row.location,category:row.category,quantity:row.quantity,employee:row.author,
        token:row.product||(row.first!=null?(row.last!==row.first?`${row.first}–${row.last}`:String(row.first)):undefined),
        total:supplier?.cost_paise!=null?supplier.cost_paise*row.quantity:null,outgoing:payments.get(row.id)};
    });
}

export function customerRows(filter:string,purchases=false):ReportRow[] {
  const directory=customerDirectory();
  return directory.flatMap((customer)=>{
    const href="/admin/customers?customer="+encodeURIComponent(customer.key);
    const base={key:customer.key,href,customer:customer.name,phone:customer.phone,location:customerLocation(customer),bargaining:customer.bargaining};
    if(filter==="repeat"&&customer.purchases.length<2)return [];
    if(purchases)return customer.purchases.map((purchase)=>({...base,key:purchase.key,href:purchase.href,date:purchase.date,
      reference:purchase.reference,model:purchase.products.map(({model})=>model).filter(Boolean).join(" · "),location:purchase.store,
      customerReference:purchase.fields.reference||purchase.fields["Customer Reference"],total:purchase.total,quantity:1,
      status:"Recorded"}));
    return [{...base,quantity:customer.purchases.length,date:customer.purchases.map(({date})=>date).sort().at(-1),
      customerReference:[...new Set(customer.purchases.map(({fields})=>fields.reference||fields["Customer Reference"]).filter(Boolean))].join(" · ")}];
  });
}

export function outstandingRows():ReportRow[] {
  const sales=saleRows("").filter((row)=>Number(row.outstanding)>0);
  return [...sales,...serviceRows("customer").filter((row)=>Number(row.outstanding)>0)];
}

export function transactionRows():ReportRow[] {
  const products=quantityProducts();
  const events=inventoryEvents(inventoryUnits(),products);
  const signature=(event:typeof events[number])=>[event.date,event.type,event.item.toLowerCase(),event.qty,event.from,event.to].join("|");
  const live=new Set(events.filter((event)=>!event.historical).map(signature));
  const keys=new Set<string>();
  return events.filter((event)=>{
    if(event.countsForAnalysis===false||/reversal|reversed|cancelled/i.test(event.type))return false;
    if(!event.historical)return true;
    if(live.has(signature(event)))return false;
    const key=[event.date,event.type,event.item,event.reference].join("|");
    if(keys.has(key))return false;
    keys.add(key);return true;
  }).map((event)=>({key:event.key,href:event.href??event.itemHref,date:event.date,type:activityTitle(event.type),reference:event.historical?"":event.reference,token:event.item,
    model:event.itemName,category:event.category,processor:event.processor,configuration:[event.ram,event.ssd].filter(Boolean).join(" / "),
    condition:event.condition,location:activityLocation(event.type,event.from,event.to),fromLocation:event.from,toLocation:event.type==="Stock OUT / Sale"?"":event.to,employee:event.actor,quantity:event.qty,
    amount:event.amount===null?null:Math.round(event.amount*100),description:event.notes}));
}
