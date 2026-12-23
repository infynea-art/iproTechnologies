import { activityLocation,activityTitle } from "../record-display";
import { canAccessLedger } from "../payment-ledger-access";
import { staffDb } from "../staff-db.mjs";
import { accountStatement,financeEntries } from "../workspace-finance";
import { provisionPaymentAccounts,salePaymentAccounts,saleTableExists } from "../workspace-sales.mjs";
import { accountAvailableTo,canUseLocation,canViewWorkspaceService,documentReferences,employeeLocations,hasWorkspacePermission,locationSettings,paymentAccountScope,workspacePolicy,resolveWorkspaceLocation } from "../workspace-policy.mjs";
import { inventoryEvents,inventoryStockSites,inventoryUnits,isAvailable,isPhysical,isService,type Unit } from "../workspace-inventory";
import { quantityProducts } from "../quantity-receipts.mjs";
import { serviceRows,saleRows } from "../reports/operations";
import { dayShift } from "../reports/stock";
import { effectiveEvents,listServiceJobs } from "../workspace-service";
import { allowedOperations,dateToday,isInventoryQCSetup,pairedServiceQC,serviceAndQCLabel,operationLabels,type Job,type ServiceEvent } from "../service-workflow";
import { ledgerDate } from "../account-ledger";
import { reconciliationIssues } from "../workspace-admin-read";
import { stockTransferReferences,transferLocation } from "../stock-transfers.mjs";

export type DashboardActor={id:number;name:string;role:string;roleId:string;location:string;locationId:string;business:string};
export const dashboardPeriods=[["today","Today"],["yesterday","Yesterday"],["week","This Week"],["month","This Month"],["last-month","Last Month"],["custom","Custom Range"]] as const;
export type PeriodKey=typeof dashboardPeriods[number][0];
export const dashboardSections=[
  ["quick","Quick Actions"],["stock","Inventory by Location and Action Centre"],["category","Category Stock and Conditions"],
  ["sales","Sales Performance"],["finance","Finance and Service"],["recent","Recent Transactions"],
] as const;
export type DashboardSection=typeof dashboardSections[number][0];
export const sectionKeys:DashboardSection[]=dashboardSections.map(([key])=>key);
export type DashboardPreferences={location:string;period:PeriodKey;order:DashboardSection[];hidden:DashboardSection[]};
type Period={key:PeriodKey;label:string;from:string;to:string;previousFrom:string;previousTo:string};
const daysBetween=(from:string,to:string)=>Math.round((Date.parse(to)-Date.parse(from))/86400000);
const monthStart=(date:string)=>date.slice(0,7)+"-01";

export function getDashboardPeriod(value:string,from:string,to:string,today=dateToday()):Period {
  const chosen=dashboardPeriods.find(([key])=>key===value)??dashboardPeriods[3];
  const [key,label]=chosen;
  const weekDay=new Date(today+"T00:00:00Z").getUTCDay();
  let start=key==="week"?dayShift(today,-(weekDay+6)%7):key==="month"?monthStart(today):key==="today"?today:dayShift(today,-1);
  let end=key==="yesterday"?start:today;
  if(key==="last-month") {end=dayShift(monthStart(today),-1);start=monthStart(end);}
  if(key==="custom") {
    start=ledgerDate(from)&&from.startsWith("20")?from:monthStart(today);
    end=ledgerDate(to)&&to.startsWith("20")&&to<=today?to:today;
    if(start>end)start=end;
  }
  const previousTo=dayShift(start,-1);
  return {key,label,from:start,to:end,previousFrom:dayShift(previousTo,-daysBetween(start,end)),previousTo};
}

export function dashboardAccess(actor:DashboardActor) {
  const owner=actor.role==="Owner / Super Admin";
  const configured=Boolean(workspacePolicy(actor));
  const store=["Store Manager","Sales Staff","BLR Store Staff","Chennai Store Staff"].includes(actor.role);
  const warehouse=["Warehouse Staff","Inventory Manager"].includes(actor.role);
  const technician=actor.role==="Service Technician";
  const accounts=actor.role==="Accounts Staff";
  const allowed=(module:string,legacy:boolean)=>owner||(configured?hasWorkspacePermission(actor,module,"View"):legacy);
  const amounts=owner||(configured?hasWorkspacePermission(actor,"Sensitive","Finance & Account Balances"):store||accounts);
  const serviceDetails=canViewWorkspaceService(actor);
  const sites=locationSettings();
  const assigned=new Set(employeeLocations(actor.id));
  const locations=sites.filter((site)=>owner||assigned.has(site.id));
  return {
    owner,locations,amounts,serviceDetails,customerInfo:owner||(configured?hasWorkspacePermission(actor,"Sensitive","Customer Information"):store),stock:allowed("Inventory",store||warehouse),sales:allowed("Sales",store),
    transfers:allowed("Stock Operations",store||warehouse),components:allowed("Components",warehouse||technician),
    finance:allowed("Finance",accounts)&&(!configured||hasWorkspacePermission(actor,"Sensitive","Finance & Account Balances")),
    service:allowed("Service & QC",serviceDetails),
    serviceDone:serviceDetails&&(owner||(configured?hasWorkspacePermission(actor,"Service & QC","Edit"):technician||actor.role==="Inventory Manager")),
    serviceQC:serviceDetails&&(owner||(configured?hasWorkspacePermission(actor,"Service & QC","Confirm"):technician||actor.role==="Inventory Manager")),
    serviceCreate:serviceDetails&&hasWorkspacePermission(actor,"Service & QC","Create"),
  };
}

export function dashboardPreferences(id:number):DashboardPreferences {
  const defaults:DashboardPreferences={location:"",period:"month",order:sectionKeys,hidden:[]};
  if(!saleTableExists("workspace_dashboard_preferences"))return defaults;
  const row=staffDb().prepare("SELECT settings FROM workspace_dashboard_preferences WHERE owner=?").get(id);
  if(!row)return defaults;
  const saved=JSON.parse(String(row.settings)) as Partial<DashboardPreferences>;
  return {...defaults,...saved,order:[...new Set([...(saved.order??[]),...sectionKeys])].filter((key)=>sectionKeys.includes(key))};
}

export function dashboardSummary(units:Unit[]) {
  return {physical:units.filter(isPhysical).length,available:units.filter(isAvailable).length,service:units.filter(isService).length,
    qc:units.filter((unit)=>unit.status==="Pending QC").length,reserved:units.filter((unit)=>unit.status==="Reserved").length};
}

const terminal=new Set(["Service Done","Delivered","Returned Without Repair","Deleted"]);
export const serviceQueue={
  inspection:{label:"Inspection Pending",statuses:["Received","Inspection Pending"]},
  service:{label:"Service Pending",statuses:["Approved","Under Service"]},
  approval:{label:"Customer Approval Pending",statuses:["Awaiting Approval"]},
  parts:{label:"Waiting for Parts",statuses:["Waiting for Parts"]},
  qc:{label:"QC Pending",statuses:["QC Pending"]},
  outside:{label:"Outside Service Pending Return",statuses:["Outside Service"]},
  collection:{label:"Ready for Customer Collection",statuses:["Ready for Collection"]},
  active:{label:"Pending Service Jobs",statuses:[]},
  complete:{label:"Ready for Service Done",statuses:[]},
  completed:{label:"Completed",statuses:["Service Done","Delivered","Returned Without Repair"]},
  overdue:{label:"Overdue Service Jobs",statuses:[]},
} as const;

export function matchesServiceQueue(job:Job,queue:string,today=dateToday()) {
  if(queue==="complete")return allowedOperations(job.kind,job.status).includes("complete");
  if(queue==="active")return !terminal.has(job.status);
  if(queue==="overdue") {
    const expected=job.expectedCompletion||job.intake.expected;
    return !terminal.has(job.status)&&Boolean(expected&&ledgerDate(expected)&&expected<today);
  }
  const choice=Object.hasOwn(serviceQueue,queue)?serviceQueue[queue as keyof typeof serviceQueue]:undefined;
  return !choice||(choice.statuses as readonly string[]).includes(job.status);
}

type SaleFact={date:string;location:string;token:string;model:string;brand:string;category:string;customer:string;amount:number|null;quantity:number;status:string;href?:string};
type ReturnedFact={date:string;location:string;token:string;amount:number;quantity:number};
type Recent={key:string;date:string;at?:number;type:string;reference:string;item:string;location:string;employee:string;amount?:number|null;status:string;href?:string;recordHref?:string};
type QuantityRow={id:string;name:string;category:string;site:string;quantity:number;bucket:"physical"|"usable"|"faulty"|"reserved"|"service"};

function normalizeLocation(value:string) {return transferLocation(value)||resolveWorkspaceLocation(value)||value;}

function returnsForSales():ReturnedFact[] {
  const db=staffDb();
  const returns:ReturnedFact[]=[];
  const settlements=saleTableExists("workspace_replacements");
  const linkedReturns=settlements&&db.prepare("SELECT 1 FROM pragma_table_info('workspace_inventory_returns') WHERE name='sale_id'").get();
  if(settlements)returns.push(...(db.prepare(`
    SELECT occurred_on AS date, location, token, credit+canceled_balance AS amount, 1 AS quantity FROM workspace_replacements
  `).all() as ReturnedFact[]));
  if(saleTableExists("workspace_inventory_returns")) {
    returns.push(...(db.prepare(`
      SELECT occurred_on AS date,location,token,0 AS amount,1 AS quantity FROM workspace_inventory_returns r
      ${linkedReturns?"WHERE NOT EXISTS (SELECT 1 FROM workspace_replacements x WHERE x.original_sale_id=r.sale_id AND x.token=r.token)":""}
    `).all() as ReturnedFact[]));
  }
  return returns.map((row)=>({...row,location:normalizeLocation(row.location)}));
}

function salesForDashboard():SaleFact[] {
  const canceled=new Map<string,number>();
  if(saleTableExists("workspace_replacements"))for(const row of staffDb().prepare(`
    SELECT original_sale_id AS sale,sum(canceled_balance) AS canceled FROM workspace_replacements GROUP BY original_sale_id
  `).all())canceled.set("SALE-"+row.sale,Number(row.canceled));
  const lines=saleRows("");
  const charged=new Set<string>();
  return lines.map((row)=>{
    const reference=String(row.reference??"");
    const restore=charged.has(reference)?0:canceled.get(reference)??0;
    charged.add(reference);
    return {date:String(row.date??""),location:normalizeLocation(String(row.location??"")),token:String(row.token??""),model:String(row.model??""),
      brand:String(row.brand??""),category:String(row.category??""),customer:String(row.customer??""),amount:typeof row.total==="number"?row.total+restore:null,quantity:Number(row.quantity??0),status:String(row.status??""),href:row.href};
  });
}

function trendLabel(key:string,group:string) {
  const date=new Date((group==="month"?key+"-01":key)+"T00:00:00Z");
  return new Intl.DateTimeFormat("en-IN",group==="month"?{month:"short",year:"2-digit",timeZone:"UTC"}:{day:"numeric",month:"short",timeZone:"UTC"}).format(date);
}

function salesTrend(period:Period,sales:SaleFact[],returns:ReturnedFact[],group:string) {
  const bucket=(date:string)=>{
    if(group==="month")return date.slice(0,7);
    if(group==="week")return dayShift(date,-((new Date(date+"T00:00:00Z").getUTCDay()+6)%7));
    return date;
  };
  const limit=group==="month"?12:group==="week"?14:21;
  const groups=new Map<string,{key:string;label:string;quantity:number;amount:number;missing:boolean}>();
  const step=group==="week"?7:1;
  let cursor=group==="month"?monthStart(period.to):bucket(period.to);
  while(groups.size<limit&&cursor>=bucket(period.from)) {
    const key=bucket(cursor);
    groups.set(key,{key,label:trendLabel(key,group),quantity:0,amount:0,missing:false});
    cursor=group==="month"?monthStart(dayShift(cursor,-1)):dayShift(cursor,-step);
  }
  for(const row of sales) {
    const item=groups.get(bucket(row.date));
    if(!item)continue;
    item.quantity+=row.quantity;item.amount+=row.amount??0;item.missing||=row.amount===null;
  }
  for(const row of returns) {
    const item=groups.get(bucket(row.date));
    if(item) {item.quantity-=row.quantity;item.amount-=row.amount;}
  }
  return [...groups.values()].reverse();
}

function stockByCategory(units:Unit[],products:ReturnType<typeof quantityProducts>,scope:(site:string)=>boolean) {
  const records:QuantityRow[]=units.filter(isPhysical).filter((unit)=>scope(unit.site)).map((unit)=>({
    id:unit.token,name:unit.model,category:"Laptop",site:unit.site,quantity:1,bucket:"physical",
  }));
  for(const item of products) {
    for(const [bucket,balances] of [[item.serviceHold?"service":"usable",item.balances],["faulty",item.faulty],["reserved",item.reserved]] as const) {
      for(const [rawSite,quantity] of Object.entries(balances)) {
        const site=normalizeLocation(rawSite);
        if(!scope(site)||quantity===0)continue;
        records.push({id:item.id,name:item.name,category:item.category,site,quantity,bucket});
      }
    }
  }
  return records;
}

const transactionEdit=(type:string)=>/\b(?:correction|corrected|edit(?:ed)?|details change|price change)\b/i.test(type);

export function dashboardData(actor:DashboardActor,access:ReturnType<typeof dashboardAccess>,location:string,period:Period,group:string,activityPeriod=false,includeEdits=false) {
  const today=dateToday();
  const sites=new Set(access.locations.map((row)=>row.stockName));
  const allowed=(site:string)=>access.owner||sites.has(normalizeLocation(site));
  const scope=(site:string)=>allowed(site)&&(!location||normalizeLocation(site)===location);
  const interval=(date:string)=>date>=period.from&&date<=period.to;
  const previous=(date:string)=>date>=period.previousFrom&&date<=period.previousTo;
  const allUnits=access.stock||access.sales?inventoryUnits():[];
  const units=allUnits.filter((unit)=>scope(unit.site));
  const products=access.stock||access.components?quantityProducts():[];
  const categoryStock=stockByCategory(access.stock?units:[],access.stock?products:products.filter((row)=>["RAM","SSD","Spare Parts"].includes(row.category)),scope);
  const locations=(access.owner?inventoryStockSites():[...sites]).filter((site)=>!location||site===location);
  if(access.owner&&(!location||location==="In Transit"))locations.push("In Transit");
  if (access.owner) for (const unit of units) if (isPhysical(unit)&&!locations.includes(unit.site)) locations.push(unit.site);
  const byLocation=locations.map((site)=>({site,...dashboardSummary(units.filter((unit)=>unit.site===site))}));
  const jobs=access.service&&saleTableExists("workspace_service_jobs")?listServiceJobs(true).filter((job)=>scope(job.intake.location)&&canUseLocation(actor,job.intake.location)):[];
  const billedService=access.finance?serviceRows("customer").filter((row)=>scope(String(row.location??""))):[];
  const sales=access.sales?salesForDashboard().filter((row)=>scope(row.location)):[];
  const returned=access.sales?returnsForSales().filter((row)=>scope(row.location)):[];
  const periodSales=sales.filter((row)=>interval(row.date));
  const periodReturns=returned.filter((row)=>interval(row.date));
  const beforeSales=sales.filter((row)=>previous(row.date));
  const beforeReturns=returned.filter((row)=>previous(row.date));
  const completedQty=periodSales.reduce((sum,row)=>sum+row.quantity,0);
  const previouslySold=beforeSales.reduce((sum,row)=>sum+row.quantity,0);
  const turnover=(line:SaleFact[],returns:ReturnedFact[])=>line.some((row)=>row.amount===null)?null:
    line.reduce((sum,row)=>sum+(row.amount??0),0)-returns.reduce((sum,row)=>sum+row.amount,0);

  if(access.finance)provisionPaymentAccounts();
  const paymentAccounts=access.finance?salePaymentAccounts():[];
  const accounts=paymentAccounts.filter((account)=>
    canAccessLedger(actor,account)&&(access.owner&&!location||[...(location?[location]:sites)].some((site)=>accountAvailableTo(account,site,actor)))
  );
  const allowedAccounts=new Map(accounts.map((account)=>[account.id,account]));
  const payments=access.finance||access.sales&&access.amounts?financeEntries():[];
  const assignedAccount=(id:number,site:string)=>{
    const account=allowedAccounts.get(id);
    return account&&(access.owner&&!location||accountAvailableTo(account,normalizeLocation(site),actor));
  };
  const visiblePayments=payments.filter((row)=>
    scope(row.location)&&assignedAccount(row.account,row.location)||
    row.kind==="transfer"&&paymentAccounts.some((account)=>account.id===row.destination&&
      Boolean(account.location||row.location)&&scope(account.location||row.location)&&assignedAccount(account.id,account.location||row.location))
  );
  const businessPayments=payments.filter((row)=>scope(row.location)&&(
    access.finance&&(access.owner||assignedAccount(row.account,row.location))||
    !access.finance&&access.sales&&row.kind==="receipt"&&row.key.startsWith("sale-")
  ));
  const actual=(pay:typeof payments,kind:"receipt"|"expense")=>pay.reduce((total,row)=>total+(row.kind===kind?row.amount:0),0);
  const inPeriod=businessPayments.filter((row)=>interval(row.date));
  const before=businessPayments.filter((row)=>previous(row.date));
  const balanceRows=accounts.map((account)=>{
    const canSeeWholeAccount=access.owner||!account.shared&&Boolean(account.location)&&scope(account.location)&&
      paymentAccountScope(account.id).locations.every((site)=>site===account.location);
    const scopedEntries=visiblePayments.filter((row)=>{
      if(row.account===account.id)return scope(row.location)&&assignedAccount(account.id,row.location);
      const destination=account.location||row.location;
      return row.destination===account.id&&scope(destination)&&assignedAccount(account.id,destination);
    });
    const activity=accountStatement(canSeeWholeAccount&&!location?payments:scopedEntries,account.id,period.from,period.to);
    const live=canSeeWholeAccount?accountStatement(payments,account.id,"",today).balance:null;
    return {account,incoming:activity.incoming,outgoing:activity.outgoing,balance:live,rows:activity.rows};
  });

  const dueSales=access.finance||access.sales&&access.amounts?saleTableExists("workspace_sales")
    ?(staffDb().prepare(`SELECT s.id,s.location,s.outstanding,s.expected_on AS due
      FROM workspace_sales s WHERE s.outstanding>0 ${saleTableExists("workspace_sale_voids")?"AND NOT EXISTS (SELECT 1 FROM workspace_sale_voids v WHERE v.sale_id=s.id)":""}`)
      .all() as {id:number;location:string;outstanding:number;due:string|null}[]).filter((order)=>scope(order.location)):[]:[];
  const dueService=billedService.filter((row)=>Number(row.outstanding)>0);
  const due=dueSales.reduce((sum,row)=>sum+row.outstanding,0)+dueService.reduce((sum,row)=>sum+Number(row.outstanding),0);
  const lateDue=dueSales.filter((row)=>row.due&&row.due<today).length;
  const pendingTransfers=access.transfers&&saleTableExists("workspace_transfers")
    ?(staffDb().prepare(`SELECT id,departed_on AS date,source,destination,status FROM workspace_transfers
      WHERE status IN ('In Transit','Partially Received','Discrepancy') ORDER BY departed_on DESC,id DESC`).all() as
      {id:number;date:string;source:string;destination:string;status:string}[]).filter((row)=>scope(row.source)||scope(row.destination)):[];
  const transferRefs=pendingTransfers.length?stockTransferReferences():new Map();
  const lowComponents=products.filter((product)=>["RAM","SSD"].includes(product.category)&&
    Object.entries(product.balances).reduce((sum,[site,qty])=>sum+(scope(site)&&site!=="In Transit"?qty:0),0)<3);
  const missingSerial=units.filter((unit)=>isPhysical(unit)&&(!unit.serial||unit.serial.trim()==="-"));
  const reconciliation=access.owner?reconciliationIssues().filter((item)=>!location||!item.detail||item.detail.includes(location)):[];
  const topByModel=new Map<string,{key:string;model:string;sold:number;stock:number;available:number;href?:string}>();
  const modelKeys=new Map(allUnits.map((unit)=>[unit.token.toLowerCase(),unit]));
  for(const sale of periodSales) {
    if(sale.category!=="Laptop")continue;
    const unit=modelKeys.get(sale.token.toLowerCase());
    const key=unit?.modelKey||[sale.brand,sale.model].filter(Boolean).join(" ").toLowerCase();
    if(!key||!sale.model)continue;
    const model=[sale.brand,sale.model].filter(Boolean).join(" ");
    const row=topByModel.get(key)??{key,model,sold:0,stock:0,available:0,href:unit?"/admin/inventory?model="+encodeURIComponent(key):undefined};
    row.sold+=sale.quantity;topByModel.set(key,row);
  }
  for(const returned of periodReturns) {
    const unit=modelKeys.get(returned.token.toLowerCase());
    const entry=unit&&topByModel.get(unit.modelKey);
    if(entry)entry.sold-=returned.quantity;
  }
  for(const unit of units) {
    const row=topByModel.get(unit.modelKey);
    if(!row)continue;
    if(isPhysical(unit))row.stock++;
    if(isAvailable(unit))row.available++;
  }
  const recent:Recent[]=[];
  if(access.owner||access.stock||access.sales||access.transfers||access.components) {
    const events=inventoryEvents(allUnits,products);
    const seen=new Set<string>();
    const records=new Map<string,{record:Recent;items:Set<string>}>();
    const live=new Set(events.filter((event)=>!event.historical).map((event)=>[event.date,event.type,event.item].join("|")));
    for(const event of events) {
      if(!includeEdits&&transactionEdit(event.type))continue;
      if(event.type==="Sale Payment"&&access.finance)continue;
      const date=event.date;
      if(!date||(activityPeriod&&!interval(date))||(!scope(event.from)&&!scope(event.to)))continue;
      const signature=[date,event.type,event.item].join("|");
      if(!access.owner) {
        const stockType=/^stock in|^stock adjustment|^inventory/i.test(event.type)||event.key.startsWith("inventory-edit:");
        const transferType=/transfer|stock move|warehouse move|service move/i.test(event.type);
        const saleType=/sale|customer return|replacement/i.test(event.type);
        const componentType=/component|RAM|SSD/i.test(event.type);
        if(!(stockType&&(access.stock||access.transfers)||transferType&&access.transfers||saleType&&access.sales||componentType&&access.components))continue;
      }
      if(event.historical&&(live.has(signature)||seen.has(signature)))continue;
      if(event.historical)seen.add(signature);
      const item=[event.item,event.itemName].filter(Boolean).join(" · ");
      const group=event.key.match(/^(?:in|sale|move|move-receive|move-edit|in-edit|in-void|sale-edit|component-move):[^:]+/)?.[0]??event.key;
      const amount=event.amount==null||!access.owner&&(!access.sales||!access.amounts)?null:Math.round(event.amount*100);
      const existing=records.get(group);
      if(existing) {
        existing.items.add(item);
        if(existing.record.amount!=null&&amount!=null)existing.record.amount+=amount;
        else existing.record.amount=null;
        continue;
      }
      records.set(group,{items:new Set([item]),record:{key:group,date,at:event.at,type:activityTitle(event.type),reference:event.historical&&!event.href?"":event.reference,item,
        location:activityLocation(event.type,event.from,event.to),employee:event.actor,amount,
        status:/revers/i.test(event.type)?"Reversed":"Recorded",recordHref:event.href??event.itemHref,href:access.owner?event.href??event.itemHref:undefined}});

    }
    for(const {record,items} of records.values()) {
      record.item=[...items].slice(0,2).join(" / ")+(items.size>2?" +"+(items.size-2)+" more":"");
      recent.push(record);
    }
  }
  if((access.owner||access.stock||access.transfers)&&saleTableExists("workspace_admin_audit")){
    const edits=staffDb().prepare(`SELECT a.id,a.occurred_at AS at,a.reference,a.updated,a.action,u.name AS employee
      FROM workspace_admin_audit a JOIN workspace_users u ON u.id=a.actor
      WHERE (a.module='Stock IN' AND a.action IN ('Correct recorded receipt','Delete receipt'))
         OR (a.module='Stock Operations' AND a.action='Delete move')`).all() as
      {id:number;at:number;reference:string;updated:string;action:string;employee:string}[];
    const dates=new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Kolkata"});
    for(const edit of edits){
      const values=JSON.parse(edit.updated) as {location:string;destination?:string;date:string;token?:string};
      const move=edit.action==="Delete move";
      const deleted=edit.action!=="Correct recorded receipt";
      if(!deleted&&!includeEdits)continue;
      if(move&&!access.transfers)continue;
      const date=values.date||dates.format(new Date(edit.at*1000));
      if((!scope(values.location)&&(!values.destination||!scope(values.destination)))||activityPeriod&&!interval(date))continue;
      const recordHref=deleted?undefined:"/admin/stock/in/"+edit.reference;
      recent.push({key:"receipt-correction-"+edit.id,date,at:edit.at,type:move?"Stock Move Reversal":deleted?"Stock IN Reversal":"Stock IN Correction",reference:"",item:values.token??"",
        location:values.destination?values.location+" → "+values.destination:values.location,employee:edit.employee,status:deleted?"Reversed":"Recorded",recordHref,href:access.owner?recordHref:undefined});
    }
  }
  if(access.owner||access.finance)for(const entry of visiblePayments) {
    if(entry.kind==="opening"||activityPeriod&&!interval(entry.date))continue;
    recent.push({key:"finance-"+entry.key,date:entry.date,type:entry.label,reference:entry.reference??"",item:entry.description,
      location:entry.location,employee:"",amount:entry.amount,status:"Recorded",
      href:access.owner?entry.href??`/admin/administration/payments/${entry.account}?module=finance&month=${entry.date.slice(0,7)}`:undefined});
  }
  if(jobs.length) {
    const references=documentReferences("service");
    const jobById=new Map(jobs.map((job)=>[job.id,job]));
    const events=staffDb().prepare("SELECT job_id,payload FROM workspace_service_events ORDER BY rowid").all() as {job_id:string;payload:string}[];
    const activity=events.map(row=>({jobId:row.job_id,event:JSON.parse(row.payload) as ServiceEvent}));
    const jobsWithQC=new Set(activity.filter(({event})=>event.action==="qc").map(({jobId})=>jobId));
    const correctedQC=new Map(effectiveEvents(activity.map(({event})=>event)).filter(event=>event.action==="qc").map(event=>[event.id,event]));
    const paired=pairedServiceQC(activity);
    for(const {jobId,event:original} of activity) {
      if(paired.qcIds.has(original.id))continue;
      const event=original.action==="qc"?correctedQC.get(original.id)??original:original;
      const job=jobById.get(jobId);
      if(!job||access.owner&&job.kind==="Internal Service"&&job.device.token)continue;
      const qcSetup=isInventoryQCSetup(event);
      if(event.action==="move"||qcSetup&&jobsWithQC.has(jobId)||!includeEdits&&(event.action==="correct"||event.action==="issues-edit"))continue;
      const combined=paired.completions.get(event.id);
      const qc=combined?(correctedQC.get(combined.id)??combined):undefined;
      const date=qc?.detail.date||event.detail.date||job.intake.date;
      if(!date||activityPeriod&&!interval(date))continue;
      const type=qc?serviceAndQCLabel:qcSetup?"QC Pending":event.action==="qc"?(event.detail.result==="Fail"?"QC Failed":"QC Completion"):
        event.action==="complete"?"Service Done":event.action==="correct"?"Service Correction":
        event.action==="receive"?"Service Opened":event.action==="delete"?"Service Reversal":operationLabels[event.action];
      recent.push({key:"service-"+event.id,date,at:event.at/1000,type,reference:references.get(job.id)??job.id,item:access.serviceDetails||job.kind==="Internal Service"?job.device.token||job.device.model:"",
        location:job.intake.location,employee:(qc?event.detail.completedBy||qc.detail.inspector:event.action==="qc"?event.detail.inspector:"")||event.actor,status:job.status,href:access.serviceDetails?"/admin/service?job="+encodeURIComponent(job.id)+"&history=1":undefined});
    }
  }
  recent.sort((a,b)=>(b.at??Date.parse(b.date)/1000)-(a.at??Date.parse(a.date)/1000)||b.key.localeCompare(a.key,"en",{numeric:true}));
  return {units,categoryStock,byLocation,jobs,completedQty,previouslySold,returns:periodReturns.length,
    salesAmount:turnover(periodSales,periodReturns),previousSales:turnover(beforeSales,beforeReturns),
    received:actual(inPeriod,"receipt"),previousReceived:actual(before,"receipt"),expenses:-actual(inPeriod,"expense"),due,dueCount:dueSales.length+dueService.length,lateDue,
    dueSales,dueService,balanceRows,trend:salesTrend(period,periodSales,periodReturns,group),
    top:[...topByModel.values()].filter((item)=>item.sold>0).sort((a,b)=>b.sold-a.sold||a.model.localeCompare(b.model)).slice(0,8),
    pendingTransfers,transferRefs,lowComponents,missingSerial,reconciliation,recent,periodSales,inPeriod,periodReturns,
    salesBreakdown:["Normal sale","Replacement sale","Returned sale"].map((label)=>{
      const rows=periodSales.filter((row)=>row.status===label);
      return {label,quantity:rows.reduce((sum,row)=>sum+row.quantity,0),amount:turnover(rows,[])};
    }),returnValue:periodReturns.reduce((sum,row)=>sum+row.amount,0)};

}

export function canViewTransactions(access:ReturnType<typeof dashboardAccess>) {
  return access.stock||access.transfers||access.components||access.sales||access.service||access.finance;
}
