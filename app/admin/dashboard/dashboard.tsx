import { employeeSubmenus } from "@/lib/employee-navigation";
import { matchingSubmenus,transferSubmenu } from "../workspace-menu";
import { canStartWorkspaceOperation,hasWorkspacePermission } from "@/lib/workspace-policy.mjs";
import { b2bStates } from "@/lib/b2b/options";
import { b2bAccess,contacts,relatedData,scopedGeography } from "@/lib/b2b/store";
import { b2bSales } from "@/lib/b2b/reports";
import { dateToday } from "@/lib/service-workflow";
import { taskIcon } from "./task-icon";
import { employeeLedgers } from "@/lib/payment-ledger-access";
import { dashboardTasks,queueKeys } from "@/lib/dashboard/tasks";
import Link from "next/link";
import Form from "next/form";
import type { ReactNode } from "react";
import { StoreIcon } from "@/app/store-icon";
import { displayDate,displayTimestamp,displayWorkspaceDay } from "@/lib/date-format";
import { dashboardAccess,dashboardData,dashboardPeriods,dashboardPreferences,dashboardSections,dashboardSummary,getDashboardPeriod,matchesServiceQueue,serviceQueue,type DashboardActor,type DashboardSection } from "@/lib/dashboard/data";
import { isAvailable,isPhysical,isService } from "@/lib/workspace-inventory";
import { serviceTypes } from "@/lib/service-workflow";
import { customStockCategories } from "@/lib/stock-categories.mjs";
import { logout } from "../actions";
import { workspaceLoginActivity } from "@/lib/admin-workspace.mjs";
import { saveDashboard } from "./actions";
import { DashboardDates,DashboardRefresh } from "./controls";

type Icon=Parameters<typeof StoreIcon>[0]["name"];
type Query=Record<string,string|string[]|undefined>;
type Cell=ReactNode;
const number=new Intl.NumberFormat("en-IN");
const currency=new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR",minimumFractionDigits:2});
const money=(value:number|null|undefined)=>value==null?"Not Recorded":currency.format(value/100);
const qty=(value:number)=>number.format(value);
const url=(path:string,params:Record<string,string>)=>{
  const query=new URLSearchParams(Object.entries(params).filter(([,value])=>value));
  return query.size?path+"?"+query:path;
};
const place=(value:string)=>value||"Not Recorded";
const inventoryColumns=[
  ["physical","Physical Qty","physical"],["available","Available Qty","on-hand"],["service","Service","service"],
  ["qc","QC Pending","qc"],["reserved","Reserved","reserved"],
] as const;
const conditions=["Excellent","Good","Fair","Service","For Circle"];
const defaultCategories=["Laptop","CPU","Monitor","RAM","SSD","Keyboard","Mouse","Accessories"];

function SalesGraph({points,metric}:{points:ReturnType<typeof dashboardData>["trend"];metric:"amount"|"quantity"}) {
  const valueOf = (point:typeof points[number]) => metric==="amount" && point.missing ? null : point[metric];
  const values = points.map(point=>valueOf(point) ?? 0);
  const minimum = Math.min(0,...values);
  const maximum = Math.max(0,...values) || (minimum===0 ? 1 : 0);
  const scale = (value:number) => ((value-minimum)/(maximum-minimum))*100;
  const format = metric==="amount" ? money : qty;
  const ticks = [...new Set([minimum,0,maximum])].reverse();
  return <figure className="db-sales-graph" aria-label={metric==="amount" ? "Sales amount over time" : "Units sold over time"}>
    <div className="db-sales-axis" aria-hidden="true">
      {ticks.map(tick=><span key={tick} style={{bottom:scale(tick)+"%"}}>{format(tick)}</span>)}
    </div>
    <div className="db-sales-scroll">
      <ol className="db-sales-columns">
        {points.map(point=>{
          const value = valueOf(point);
          const label = value===null ? "Not recorded" : format(value);
          return <li key={point.key}>
            <div className="db-sales-plot" tabIndex={0} role="img" aria-label={point.label+": "+label} title={point.label+": "+label}>
              {ticks.map(tick=><span key={tick} className="db-sales-gridline" data-zero={tick===0} style={{bottom:scale(tick)+"%"}}/>)}
              {value!==null && <span className="db-sales-bar" data-negative={value<0} style={{
                bottom:scale(Math.min(0,value))+"%",height:Math.max(value===0 ? 1 : 0,Math.abs(scale(value)-scale(0)))+"%",
              }}/>}
              <span className="db-sales-value" aria-hidden="true">{label}</span>
            </div>
            <span className="db-sales-period">{point.label}</span>
          </li>;
        })}
      </ol>
    </div>
  </figure>;
}

function Table({head,rows,label,compact=false}:{head:string[];rows:{key:string;cells:Cell[]}[];label:string;compact?:boolean}) {
  return <div className={compact?"db-table db-table-compact":"db-table"} tabIndex={0} role="region" aria-label={label}>
    <table><thead><tr>{head.map((heading)=><th key={heading} scope="col">{heading}</th>)}</tr></thead>
      <tbody>{rows.length?rows.map(({key,cells})=><tr key={key}>{cells.map((cell,index)=>index===0
        ?<th key={index} scope="row">{cell}</th>:<td key={index}>{cell}</td>)}</tr>):<tr><td colSpan={head.length}>No matching records.</td></tr>}</tbody>
    </table>
  </div>;
}

function Panel({title,children,action,id}:{title:string;children:ReactNode;action?:ReactNode;id?:string}) {
  return <section className="db-panel" id={id}><header><h2>{title}</h2>{action}</header>{children}</section>;
}

function Compare({value,prior,format}:{value:number|null;prior:number|null;format:(value:number)=>string}) {
  if(value==null||prior==null)return <small>Comparison unavailable</small>;
  const delta=value-prior;
  if(delta===0)return <small>Same as previous period</small>;
  return <small data-change={delta>0?"up":"down"}>{delta>0?"+":"−"}{format(Math.abs(delta))} vs previous period</small>;
}


function B2BDashboardSummary({user,from,to,showAmounts,canOpen}:{user:DashboardActor;from:string;to:string;showAmounts:boolean;canOpen:(href:string)=>boolean}) {
  if(!b2bAccess(user))return null;
  const contactsInScope=contacts(user);
  const accessible=new Set(scopedGeography(user).filter(row=>row.level===0).map(row=>row.id));
  const states=b2bStates.filter(([id])=>accessible.has(id)&&canOpen(url("/admin/b2b",{state:id})));
  if(!states.length)return null;
  const today=dateToday();
  return <Panel title="B2B Business Development">
    <div className="db-finance-values">{states.map(([id,label])=>{
      const people=contactsInScope.filter(row=>row.state===id);
      const followUps=relatedData(people).followUps.filter(row=>row.due<=today&&!row.done);
      const sales=showAmounts?b2bSales(people).filter(row=>row.date>=from&&row.date<=to).reduce((sum,row)=>sum+row.total,0):null;
      return <Link key={id} href={url("/admin/b2b",{state:id})}><strong>{label}</strong>
        <span>{qty(people.length)} contacts · {qty(followUps.length)} follow-ups due{sales===null?"":" · "+money(sales)+" in sales"}</span></Link>;
    })}</div>
  </Panel>;
}

export function Dashboard({user,query}:{user:DashboardActor;query:Query}) {
  const access=dashboardAccess(user);
  const preferences=dashboardPreferences(user.id);
  const submenus=employeeSubmenus(user);
  const canOpen=(href:string)=>{
    if(!submenus)return true;
    const [path,search]=href.split("?");
    const options=matchingSubmenus(path,new URLSearchParams(search));
    return !options.length||options.some(option=>submenus.includes(option));
  };
  const read=(key:string,fallback="")=>{const value=query[key];return typeof value==="string"?value:fallback;};
  const selected=read("location",preferences.location);
  const siteNames=access.locations.map((site)=>site.stockName);
  const location=siteNames.includes(selected)||access.owner&&selected==="In Transit"?selected:"";
  const period=getDashboardPeriod(read("period",preferences.period),read("from"),read("to"));
  const group=read("group")==="month"?"month":read("group")==="week"?"week":"day";
  const metric=access.amounts&&read("metric")==="amount"?"amount":"quantity";
  const detail=read("detail");
  const view=(changes:Record<string,string>,anchor="")=>url("/admin",{
    location,period:period.key,from:period.key==="custom"?period.from:"",to:period.key==="custom"?period.to:"",group,metric,...changes,
  })+anchor;
  const drill=(name:string,params:Record<string,string>={})=>view({detail:name,...params},"#dashboard-records");
  const data=dashboardData(user,access,location,period,group);
  const total=dashboardSummary(data.units);
  const dateFilter={from:period.from,to:period.to};
  const liveInventory=(status:string,site=location,condition="")=>{
    if(access.owner&&site&&site!=="In Transit"&&!siteNames.includes(site))return drill("inventory",{status,site,condition});
    return access.owner?url("/admin/inventory",{view:"laptops",status,location:site==="In Transit"?"":site,condition})
      :drill("inventory",{status,site,condition});
  };
  const salesLink=drill("sales");
  const financeLink=access.owner?url("/admin/finance",{location,...dateFilter}):drill("payments");
  const outstandingLink=drill("outstanding");
  const serviceLink=(queue="",type="",status="",site=location)=>url("/admin/service",{entry:"1",queue,type,status,location:site});
  const ledgers=access.owner?[]:employeeLedgers(user);
  const ledgerIds=new Set(ledgers.map(({id})=>id));
  const ledgerPath="/admin/administration/payments?module=finance";
  const showAssignedAccounts=ledgers.length>0&&canOpen(ledgerPath);
  const accountLink=(id:number)=>access.owner||ledgerIds.has(id)?url("/admin/administration/payments/"+id,{module:"finance",month:period.to.slice(0,7)}):drill("account",{account:String(id)});
  const scopeLabel=location||(access.owner?"All locations":"Assigned locations");
  const liveLabel="Live · "+scopeLabel;
  const periodLabel=period.from===period.to?displayDate(period.from):displayDate(period.from)+" – "+displayDate(period.to);
  const defaultCash=data.balanceRows.find(({account})=>account.method==="Cash"&&account.location===(location||user.location))??data.balanceRows.find(({account})=>account.method==="Cash")??data.balanceRows[0];
  const actions:{label:string;icon:Icon;href:string}[]=[];
  const stockEntry=access.transfers&&hasWorkspacePermission(user,"Stock Operations","Create")&&hasWorkspacePermission(user,"Stock Operations","Confirm");
  if(canStartWorkspaceOperation(user,"Stock Operations"))actions.push({label:"Stock IN",icon:"box",href:"/admin/stock/in"});
  if(canStartWorkspaceOperation(user,"Sales"))actions.push({label:"New Sale",icon:"cart",href:"/admin/sales/new"});
  if(stockEntry)actions.push({label:"Stock Move",icon:"transfer",href:transferSubmenu("Stock Move")});
  if(access.serviceCreate){
    const serviceEntries=[
      "/admin/service?entry=1&new=1",
      url("/admin/service",{receive:"1",type:"Existing Customer Service"}),
      url("/admin/service",{receive:"1",type:"External Customer Service"}),
    ];
    const entry=access.owner?"/admin/service?receive=1":serviceEntries.find(canOpen);
    if(entry)actions.push({label:"New Service",icon:"tools",href:entry});
  }
  if(access.serviceDone)actions.push({label:"Service Done",icon:"tools",href:serviceLink("complete")});
  if(access.serviceQC)actions.push({label:"Complete QC",icon:"condition",href:serviceLink("qc")});
  if(canStartWorkspaceOperation(user,"Components"))actions.push({label:"Component Movement",icon:"memory",href:"/admin/components?view=new"});
  if(hasWorkspacePermission(user,"Returns & Replacements","View"))actions.push({label:"Return / Replacement",icon:"history",href:"/admin/replacements"});
  if(showAssignedAccounts)actions.push({label:"Payment Accounts",icon:"wallet",href:ledgerPath});
  if(access.owner&&defaultCash)actions.push(
    {label:"Amount IN",icon:"paymentIn",href:accountLink(defaultCash.account.id)+"&quick=receipt"},
    {label:"Amount OUT",icon:"paymentOut",href:accountLink(defaultCash.account.id)+"&quick=expense"},
  );

  const {tasks,inspections,transit}=dashboardTasks(data,access,drill,serviceLink,liveInventory("transit"));
  const openLink=(href:string,content:ReactNode)=>canOpen(href)?<Link href={href}>{content}</Link>:content;
  const taskList=tasks.length?<ul className="db-tasks">{tasks.map((task)=><li key={task.name}>
    {openLink(task.href,<><StoreIcon name={taskIcon(task.name)}/><span>{task.name}</span><strong data-warning={task.warn}>{qty(task.count)}</strong><span aria-hidden="true">›</span></>)}
  </li>)}</ul>:<p className="db-empty">No pending actions for {scopeLabel.toLowerCase()}.</p>;
  const kpis:{label:string;icon:Icon;href:string;value:string;context:string;comparison?:ReactNode}[]=[];
  if(access.stock)kpis.push(
    {label:"Total Physical Stock",icon:"box",href:liveInventory("physical"),value:qty(total.physical),context:liveLabel},
    {label:"Available for Sale",icon:"laptop",href:liveInventory("on-hand"),value:qty(total.available),context:liveLabel},
  );
  if(access.sales)kpis.push(
    {label:"Units Sold",icon:"cart",href:salesLink,value:qty(data.completedQty),context:periodLabel,comparison:<Compare value={data.completedQty} prior={data.previouslySold} format={qty}/>},
  );
  if(access.sales&&access.amounts)kpis.push(
    {label:"Total Sales",icon:"chart",href:salesLink,value:money(data.salesAmount),context:periodLabel,comparison:<Compare value={data.salesAmount} prior={data.previousSales} format={money}/>},
  );
  if(access.finance||access.sales&&access.amounts)kpis.push({label:"Customer Outstanding",icon:"wallet",href:outstandingLink,value:money(data.due),context:liveLabel});

  const physicalUnits=data.units.filter(isPhysical);
  const conditionRows=conditions.map((name)=>({name,count:physicalUnits.filter((unit)=>unit.condition===name).length}));
  const conditionMax=Math.max(1,...conditionRows.map((row)=>row.count));
  const categoryNames=[...new Set([...(access.stock?defaultCategories:["RAM","SSD","Spare Parts"]),
    ...(access.stock?customStockCategories().map((record)=>record.name):[]),...data.categoryStock.map((row)=>row.category)])];
  const categorySites=location?[location]:[
    ...["Warehouse","Bangalore store","Chennai store"].filter((site)=>siteNames.includes(site)),
    ...((access.owner||siteNames.some((site)=>!["Warehouse","Bangalore store","Chennai store"].includes(site)))?["other-sites"]:[]),
  ];
  const standardSites=["Warehouse","Bangalore store","Chennai store"];
  const categoryScope=(site:string,target:string)=>!target||(target==="other-sites"?!standardSites.includes(site):site===target);
  const categoryRows=categoryNames.flatMap((name)=>{
    const split=["RAM","SSD"].includes(name);
    const buckets=split?[["usable","Usable"],["faulty","Faulty"],...(data.categoryStock.some((row)=>row.category===name&&row.bucket==="reserved")?[["reserved","Reserved"]]:[])]:[["",""]];
    return buckets.map(([bucket,label])=>{
      const records=data.categoryStock.filter((row)=>row.category===name&&(!bucket||row.bucket===bucket));
      const sum=(site:string)=>records.filter((row)=>categoryScope(row.site,site)).reduce((value,row)=>value+row.quantity,0);
      return {key:name+bucket,cells:[name+(label?" · "+label:""),...[...categorySites,""].map((site)=>
        <Link key={site} href={drill("category",{category:name,bucket,site})}>{qty(sum(site))}</Link>)]};
    });
  });
  const sections:Partial<Record<DashboardSection,ReactNode>>={
    quick:actions.some(action=>canOpen(action.href))&&<Panel title="Quick Actions" id="quick-create">
      <nav className="db-quick" aria-label="Quick actions">{actions.filter(action=>canOpen(action.href)).map((action)=><Link key={action.label} href={action.href}>
        <span><StoreIcon name={action.icon}/></span>{action.label}</Link>)}</nav>
    </Panel>,
    stock:<div className={access.stock?"db-pair db-inventory":"db-pair"}>
      {access.stock&&<Panel title="Laptop Inventory by Location" action={<span className="db-caption">Live stock</span>}>
        <Table label="Laptop inventory by location" head={["Location",...inventoryColumns.map(([,title])=>title)]}
          rows={[...data.byLocation,{site:"Grand Total",...total}].map((row)=>({
            key:row.site,cells:[row.site==="Grand Total"?"Grand Total":place(row.site),...inventoryColumns.map(([key,,status])=>
              <Link key={key} href={row.site==="In Transit"?drill("inventory",{status,site:row.site}):liveInventory(status,row.site==="Grand Total"?location:row.site)}>{qty(row[key])}</Link>)],
          }))}/>
      </Panel>}
      <Panel title="Action Centre" id="action-centre" action={<span className="db-caption">{qty(tasks.reduce((count,row)=>count+row.count,0))} items</span>}>{taskList}</Panel>
    </div>,
    category:(access.stock||access.components)&&<div className="db-pair">
      <Panel title="Category-Wise Stock"><Table label="Category-wise stock" head={["Category",...categorySites.map((site)=>site==="other-sites"?"Other / In Transit":site),"Total Qty"]} rows={categoryRows}/></Panel>
      {access.stock&&<Panel title="Laptop Condition Overview" action={<span className="db-caption">Live stock</span>}>
        <ul className="db-conditions">{conditionRows.map(({name,count},i)=><li key={name} data-condition={i}>
          <Link href={liveInventory("physical",location,name)}><span>{name}</span><span className="db-track" aria-hidden="true"><i style={{width:(count/conditionMax*100)+"%"}}/></span><strong>{qty(count)}</strong></Link>
        </li>)}</ul>
        <div className="db-statuses">
          {([["QC Pending",total.qc,"qc"],["Reserved",total.reserved,"reserved"],["In Transit",transit,"transit"]] as const)
            .map(([label,value,status])=><Link key={status} href={liveInventory(status)}>{label} <strong>{qty(value)}</strong></Link>)}
        </div>
      </Panel>}
    </div>,
    sales:access.sales&&<div className="db-pair">
      <Panel title="Sales Performance" id="sales-performance">
        <div className="db-chart-controls">
          <nav aria-label="Sales grouping">{([["day","Daily"],["week","Weekly"],["month","Monthly"]] as const).map(([key,label])=>
            <Link key={key} href={view({group:key},"#sales-performance")} aria-current={group===key?"true":undefined}>{label}</Link>)}</nav>
          {access.amounts&&<nav aria-label="Sales measure">{([["quantity","Sold quantity"],["amount","Sales amount"]] as const).map(([key,label])=>
            <Link key={key} href={view({metric:key},"#sales-performance")} aria-current={metric===key?"true":undefined}>{label}</Link>)}</nav>}
        </div>
        <SalesGraph points={data.trend} metric={metric}/>
        <p className="db-caption">Latest {data.trend.length} {group==="month"?"months":group==="week"?"weeks":"days"} in this range. Returns are deducted in the period recorded.</p>
      </Panel>
      <Panel title="Top-Selling Models" action={<span className="db-caption">{periodLabel}</span>}>
        <Table label="Top-selling models" head={["Model","Sold Qty",...(access.stock?["Current Stock","Available Stock"]:[])]} rows={data.top.map((row)=>({
          key:row.key,cells:[access.owner&&row.href?<Link href={row.href+(location?"&location="+encodeURIComponent(location):"")}>{row.model}</Link>:row.model,
            qty(row.sold),...(access.stock?[qty(row.stock),<span key="available" className={row.available<3?"db-warning":undefined}>{qty(row.available)}{row.available===0?" · Out of stock":row.available<3?" · Low":""}</span>]:[])],
        }))}/>
        {access.stock&&data.top.some((row)=>row.available<row.sold)&&<p className="db-caption">Review replenishment where available stock is below the selected period’s net units sold.</p>}
      </Panel>
    </div>,
    finance:(access.finance||access.service||showAssignedAccounts)&&<div className="db-pair">
      {access.finance&&<Panel title="Finance Overview" action={<Link href={drill("accounts")}>View All Accounts</Link>}>
        <div className="db-finance-values">
          {access.sales&&<Link href={salesLink}><span>Total Sales</span><strong>{money(data.salesAmount)}</strong></Link>}
          <Link href={drill("payments",{kind:"expense"})}><span>Total Expenses</span><strong>{money(data.expenses)}</strong></Link>
          <Link href={outstandingLink}><span>Customer Outstanding</span><strong>{money(data.due)}</strong></Link>
        </div>
        <Table compact label="Payment accounts" head={["Account","Amount IN","Amount OUT","Recorded Balance"]} rows={data.balanceRows.map(({account,incoming,outgoing,balance})=>({
          key:String(account.id),cells:[<Link key={account.id} href={accountLink(account.id)}>{account.name}{account.method==="Cash"&&account.location?" · "+account.location:""}</Link>,
            money(incoming),money(outgoing),money(balance)],
        }))}/>
        <div className="db-statuses"><Link href={drill("payments",{kind:"closing"})}>View Cash Closings</Link>
          {access.owner&&<Link href={url("/admin/finance",{location,action:"closing"})+"#finance-entry"}>Record Cash Closing</Link>}</div>
        <p className="db-caption">IN and OUT follow the selected period. Recorded balances are current ledger totals. Bank verification is available in the individual ledger.</p>
      </Panel>}
      {!access.finance&&showAssignedAccounts&&<Panel title="Payment Accounts" action={<Link href={ledgerPath}>View accounts</Link>}>
        <ul>{ledgers.map(({id,name})=><li key={id}>{openLink(accountLink(id),name)}</li>)}</ul>
      </Panel>}
      {access.service&&<Panel title="Service Overview" action={canOpen(serviceLink())?<Link href={serviceLink()}>View Service</Link>:undefined}>
        <Table label="Service by type and status" head={["Service Type","Pending","Under Service","QC Pending","Completed","Ready for Collection"]}
          rows={serviceTypes.map((type)=>({
            key:type,cells:[openLink(serviceLink("",type),type==="Internal Service"?"Internal Inventory Service":type),
              ...[["active",""],["","Under Service"],["qc",""],["completed",""],["collection",""]].map(([queue,status])=>openLink(serviceLink(queue,type,status),qty(data.jobs.filter((job)=>job.kind===type&&(status?job.status===status:matchesServiceQueue(job,queue))).length)))],
          }))}/>
        <div className="db-statuses">{queueKeys.map((key)=>{
          const count=data.jobs.filter((job)=>matchesServiceQueue(job,key)).length;
          return count?<Link key={key} href={serviceLink(key)}>{serviceQueue[key].label} <strong>{qty(count)}</strong></Link>:null;
        })}<Link href={serviceLink("overdue")}>Overdue <strong className="db-warning">{qty(data.jobs.filter((job)=>matchesServiceQueue(job,"overdue")).length)}</strong></Link></div>
      </Panel>}
    </div>,
    recent:(access.owner||access.finance||access.service||access.sales||access.stock||access.transfers||access.components)&&<Panel title="Recent Transactions"
      action={<Link href="/admin/transactions">View All Transactions</Link>}>
      {recentTable(data.recent.slice(0,10),access.amounts,canOpen)}
    </Panel>,
  };

  const inventoryMatches=()=>data.units.filter((unit)=>{
    const site=read("site");
    const status=read("status");
    const condition=read("condition");
    const match=status==="on-hand"?isAvailable(unit):status==="service"?isService(unit):status==="qc"?unit.status==="Pending QC":
      status==="reserved"?unit.status==="Reserved":status==="transit"?unit.status==="In Transit":isPhysical(unit);
    return match&&(!site||unit.site===site)&&(!condition||unit.condition===condition);
  });
  const unitTable=(units:typeof data.units)=><Table label="Laptop records" head={["Token","Model","Location","Condition","Status","Serial Number"]}
    rows={units.map((unit)=>({key:unit.token,cells:[
      access.owner?<Link key={unit.token} href={url("/admin/inventory",{token:unit.token})}>{unit.token}</Link>:unit.token,
      [unit.brand,unit.model].filter(Boolean).join(" "),place(unit.site),unit.condition,unit.status||"Not Recorded",unit.serial||"Not Recorded",
    ]}))}/>;
  const account=detail==="account"?data.balanceRows.find(({account})=>String(account.id)===read("account")):undefined;
  const drillPanels:Record<string,()=>{title:string;body:ReactNode}|undefined>={
    inventory:()=>access.stock?{title:"Laptop Records",body:unitTable(inventoryMatches())}:undefined,
    inspection:()=>access.stock?{title:"Inspection Pending",body:<>
      {access.service&&<p className="db-caption"><Link href={serviceLink("inspection")}>View service inspection jobs</Link></p>}
      {unitTable(inspections)}
    </>}:undefined,
    serial:()=>access.stock?{title:"Laptops Missing Serial Numbers",body:unitTable(data.missingSerial)}:undefined,
    category:()=>(access.stock||access.components)&&categoryNames.includes(read("category"))?{
      title:read("category")+" Stock",body:<Table label="Category stock records" head={["Token / Product ID","Product","Location","Stock","Quantity"]}
        rows={data.categoryStock.filter((row)=>row.category===read("category")&&categoryScope(row.site,read("site"))&&(!read("bucket")||row.bucket===read("bucket")))
          .map((row)=>({key:[row.id,row.site,row.bucket].join("-"),cells:[row.id,row.name,place(row.site),row.bucket,qty(row.quantity)]}))}/>,
    }:undefined,
    sales:()=>access.sales?{title:"Sales Records",body:<>
      <div className="db-statuses">{data.salesBreakdown.map((row)=><span key={row.label}>{row.label} <strong>{qty(row.quantity)}{access.amounts?" · "+money(row.amount):""}</strong></span>)}
        <span>Returns recorded <strong>{qty(data.returns)}{access.amounts?" · −"+money(data.returnValue):""}</strong></span>
        {access.owner&&<Link href={url("/admin/sales",{location,...dateFilter})}>Open Sales</Link>}
      </div>
      <Table label="Confirmed sale lines" head={["Date","Token / Product","Model",...(access.customerInfo?["Customer"]:[]),"Location","Qty",...(access.amounts?["Amount"]:[]),"Sale Type"]}
        rows={data.periodSales.map((row,index)=>({key:String(index),cells:[displayDate(row.date),
          access.owner&&row.href?<Link key={index} href={row.href}>{row.token||"Open sale"}</Link>:row.token,
          [row.brand,row.model].filter(Boolean).join(" "),...(access.customerInfo?[row.customer||"Not Recorded"]:[]),place(row.location),qty(row.quantity),...(access.amounts?[money(row.amount)]:[]),row.status,
        ]}))}/>
      {data.periodReturns.length>0&&<Table label="Returns in selected period" head={["Return Date","Token","Location","Qty",...(access.amounts?["Deduction"]:[])]}
        rows={data.periodReturns.map((row,index)=>({key:String(index),cells:[displayDate(row.date),row.token,place(row.location),qty(row.quantity),...(access.amounts?[money(row.amount)]:[])]}))}/>}
    </>}:undefined,
    outstanding:()=>access.finance||access.sales&&access.amounts?{title:"Customer Outstanding",body:<Table label="Outstanding sale and service balances"
      head={["Record","Location","Payment Date","Outstanding"]} rows={[
        ...data.dueSales.map((row)=>({key:"sale"+row.id,cells:[access.owner?<Link key={row.id} href={"/admin/sales/"+row.id}>SALE-{row.id}</Link>:"SALE-"+row.id,
          place(row.location),displayDate(row.due),money(row.outstanding)]})),
        ...data.dueService.map((row,index)=>({key:"service"+index,cells:[
          access.service&&row.href?<Link key={index} href={row.href}>{String(row.reference??"Service")}</Link>:String(row.reference??"Service"),
          place(String(row.location??"")),displayDate(typeof row.due==="string"?row.due:undefined),money(Number(row.outstanding)),
        ]})),
      ]}/>}:undefined,
    transfers:()=>access.transfers?{title:"Pending Transfers",body:<Table label="Pending stock transfers" head={["Record","Date","From","To","Status"]}
      rows={data.pendingTransfers.map((row)=>{
        const ref=data.transferRefs.get(row.id)??"Transfer "+row.id;
        return {key:String(row.id),cells:[access.owner?<Link key={row.id} href={"/admin/transfers/"+row.id}>{ref}</Link>:ref,
          displayDate(row.date),place(row.source),place(row.destination),row.status]};
      })}/>}:undefined,
    low:()=>access.components||access.owner?{title:"Low RAM & SSD Stock",body:<Table label="Component stock below three usable units"
      head={["Product","Category","Usable at Current Scope"]} rows={data.lowComponents.map((row)=>({
        key:row.id,cells:[access.owner?<Link key={row.id} href={url("/admin/components",{category:row.category})}>{row.name}</Link>:row.name,
          row.category,qty(data.categoryStock.filter((entry)=>entry.id===row.id&&entry.bucket==="usable"&&entry.site!=="In Transit").reduce((sum,entry)=>sum+entry.quantity,0))],
      }))}/>}:undefined,
    reconciliation:()=>access.owner?{title:"Reconciliation Issues",body:<Table label="Reconciliation issues" head={["Record","Issue","Details"]}
      rows={data.reconciliation.map((row)=>({key:row.key,cells:[<Link key={row.key} href={row.href}>{row.record}</Link>,row.type,row.detail]}))}/>}:undefined,
    payments:()=>access.finance||access.sales&&access.amounts?{title:read("kind")==="receipt"?"Money Received":read("kind")==="expense"?"Expenses":read("kind")==="closing"?"Cash Closings":"Finance Transactions",
      body:paymentTable(data.inPeriod.filter((row)=>!read("kind")||read("kind")===row.kind),access.owner,financeLink,access.finance)}:undefined,
    account:()=>account?{title:account.account.name,body:paymentTable(account.rows,access.owner,financeLink)}:undefined,
    accounts:()=>access.finance?{title:"Payment Accounts",body:<Table label="Active accounts" head={["Account","Location","Amount IN","Amount OUT","Recorded Balance"]}
      rows={data.balanceRows.map(({account,incoming,outgoing,balance})=>({key:String(account.id),cells:[
        <Link key={account.id} href={accountLink(account.id)}>{account.name}</Link>,account.shared?"Shared":place(account.location),money(incoming),money(outgoing),money(balance),
      ]}))}/>}:undefined,
    recent:()=>access.owner||access.finance||access.service||access.sales||access.stock||access.transfers||access.components?{title:"All Recent Transactions",body:recentTable(data.recent,access.amounts,canOpen)}:undefined,
  };
  const records=Object.hasOwn(drillPanels,detail)?drillPanels[detail]():undefined;
  return <main className="admin-dashboard-main business-dashboard">
    <DashboardRefresh/>
    <header className="db-heading">
      <div><h1>Business Overview</h1><p>Welcome, {user.name} <span aria-hidden="true">·</span> {new Intl.DateTimeFormat("en-IN",{weekday:"long",timeZone:"Asia/Kolkata"}).format(new Date())}, {displayWorkspaceDay(new Date())}</p></div>
      <div className="db-heading-controls">
        <Form action="/admin" key={[location,period.key,period.from,period.to].join("|")} className="db-filters" scroll={false}>
          <label>Location<select name="location" defaultValue={location}><option value="">{access.owner?"All Locations":"Assigned Locations"}</option>
            {siteNames.map((name)=><option key={name}>{name}</option>)}{access.owner&&<option>In Transit</option>}
          </select></label>
          <DashboardDates period={period.key} periods={dashboardPeriods} from={period.from} to={period.to}/>
          <input type="hidden" name="group" value={group}/><input type="hidden" name="metric" value={metric}/>
          <button>Apply</button>
        </Form>
        <details className="db-popover"><summary aria-label="Notifications" title="Notifications"><StoreIcon name="bell"/>{tasks.some((row)=>row.warn)&&<i/>}</summary>
          <div><h2>Notifications</h2>{taskList}</div>
        </details>
        {actions.length>0&&<details className="db-popover db-create"><summary>+ Quick Create</summary><div>
          {actions.filter(action=>canOpen(action.href)).map((action)=><Link key={action.label} href={action.href}><StoreIcon name={action.icon}/>{action.label}</Link>)}
        </div></details>}
        <details className="db-popover" id="dashboard-settings"><summary aria-label="Dashboard Settings" title="Dashboard Settings"><StoreIcon name="settings"/></summary>
          <div><h2>Dashboard Settings</h2>
            <form className="db-preferences" action={saveDashboard}>
              <label>Default location<select name="defaultLocation" defaultValue={preferences.location}><option value="">{access.owner?"All Locations":"Assigned Locations"}</option>
                {siteNames.map((name)=><option key={name}>{name}</option>)}</select></label>
              <label>Default date range<select name="defaultPeriod" defaultValue={preferences.period}>
                {dashboardPeriods.filter(([key])=>key!=="custom").map(([key,label])=><option key={key} value={key}>{label}</option>)}
              </select></label>
              <fieldset><legend>Sections and display order</legend>
                {preferences.order.map((key,index)=><div key={key}><label><input type="checkbox" name="show" value={key} defaultChecked={!preferences.hidden.includes(key)}/>
                  {dashboardSections.find(([section])=>section===key)?.[1]}</label>
                  <input aria-label={"Position of "+dashboardSections.find(([section])=>section===key)?.[1]} type="number" name={"position-"+key}
                    min={1} max={preferences.order.length} defaultValue={index+1} required/>
                </div>)}
              </fieldset>
              <div><button name="intent" value="save">Save Preferences</button><button name="intent" value="reset" formNoValidate>Restore Defaults</button></div>
            </form>
          </div>
        </details>
      </div>
    </header>
    {kpis.length>0&&<section aria-label="Business summary" className="db-kpis">{kpis.map((card)=><Link key={card.label} href={card.href} className="db-kpi">
      <span><StoreIcon name={card.icon}/>{card.label}</span><strong>{card.value}</strong><small>{card.context}</small>{card.comparison}
    </Link>)}</section>}
    <B2BDashboardSummary user={user} from={period.from} to={period.to} showAmounts={access.amounts} canOpen={canOpen}/>
    {records&&<Panel id="dashboard-records" title={records.title} action={<Link href={view({})}>Close Records</Link>}>{records.body}</Panel>}
    {preferences.order.filter((key)=>!preferences.hidden.includes(key)&&sections[key]).map((key)=><div key={key}>{sections[key]}</div>)}
    <details id="account" className="db-panel db-account"><summary>Account</summary>
      <p>{user.name} · {user.role} · {user.location}</p>
      <ul>{workspaceLoginActivity(user.id).map(({id,action,occurred_at})=><li key={id}>
        {({owner_created:"Owner account created",signed_in:"Signed in",signed_out:"Signed out",signed_out_all:"Signed out on all devices",profile_updated:"Profile updated"} as Record<string,string>)[action]??action} · {displayTimestamp(occurred_at*1000)}
      </li>)}</ul>
      <form action={logout}><button name="device" value="current">Sign out</button> <button name="device" value="all">Sign out on all devices</button></form>
    </details>
  </main>;
}

function recentTable(rows:ReturnType<typeof dashboardData>["recent"],showAmounts:boolean,canOpen:(href:string)=>boolean) {
  return <Table label="Recent transactions" head={["Date & Time","Transaction Type","Reference","Token / Product","Location","Employee",...(showAmounts?["Amount"]:[]),"Status"]}
    rows={rows.map((row)=>({key:row.key,cells:[row.at?displayTimestamp(row.at*1000):displayDate(row.date),
      <span key="type" className="db-transaction-type"><StoreIcon name={taskIcon(row.type)}/>{row.type}</span>,
      row.href&&canOpen(row.href)?<Link key="record" href={row.href} prefetch={false}>{row.reference||"Open record"}</Link>:row.reference||"Not Recorded",
      row.item||"Not Recorded",row.location||"Not Recorded",row.employee||"Not Recorded",...(showAmounts?[money(row.amount)]:[]),
      <span key="status" className="db-tag" data-status={row.status}>{row.status}</span>,
    ]}))}/>;
}

function paymentTable(rows:ReturnType<typeof dashboardData>["inPeriod"],owner:boolean,fallback:string,finance=true) {
  return <Table label="Payment records" head={["Date","Transaction","Reference","Description","Location","Amount"]}
    rows={rows.map((row)=>({key:row.key,cells:[displayDate(row.date),row.label,
      owner?<Link key={row.key} href={row.href??fallback}>{row.reference||"Open ledger"}</Link>:row.reference||"Not Recorded",
      finance?row.description:"Sale collection",place(row.location),money(row.amount)]}))}/>;
}
