import { canViewFullWorkspace,canStartWorkspaceOperation,canConfirmWorkspaceOperation,canUseLocation,hasWorkspacePermission } from "@/lib/workspace-policy.mjs";
import { EmployeeModule } from "@/app/admin/employee-module";
import { randomUUID } from "node:crypto";
import { Suspense } from "react";
import Link from "next/link";
import Form from "next/form";
import { notFound,redirect } from "next/navigation";
import { readAdminSession } from "../session";
import { StoreIcon } from "@/app/store-icon";
import { WorkspaceTable } from "../workspace-table";
import { displayDate, displayTimestamp } from "@/lib/date-format";
import { dateToday,locationLabel } from "@/lib/service-workflow";
import { staffDb } from "@/lib/staff-db.mjs";
import { saleTableExists } from "@/lib/workspace-sales.mjs";
import { inventoryEvents,inventoryUrl } from "@/lib/workspace-inventory";
import { componentActions,componentCustomerJobs,componentLaptopOptions,componentLocations,componentMovements,componentProducts } from "@/lib/workspace-components";
import { ComponentCorrection,ComponentMovementForm } from "./movement-form";
import "./components.css";

const filters=[["","All Components"],["RAM","RAM"],["SSD","SSD"],["spare","Spare Parts"],["faulty","Faulty Stock"]] as const;
const sum=(values:Record<string,number>)=>Object.values(values).reduce((total,value)=>total+value,0);

export default function ComponentsPage({searchParams}:PageProps<"/admin/components">) {
  return <Suspense fallback={<p className="admin-inventory" role="status">Loading components…</p>}><ComponentsContent searchParams={searchParams}/></Suspense>;
}

async function ComponentsContent({searchParams}:Pick<PageProps<"/admin/components">,"searchParams">) {
  const owner=await readAdminSession();
  if(!owner)redirect("/admin/login");
  const query=await searchParams;
  const canStart=canStartWorkspaceOperation(owner,"Components");
  if(query.view==="new"&&!canStart)notFound();
  if(query.view!=="new"&&!canViewFullWorkspace(owner))return <EmployeeModule actor={owner} module="Components" path="/admin/components" query={query}/>;
  const allowedLocations=componentLocations.filter(site=>canUseLocation(owner,site));
  const view=query.view==="new"||query.view==="history"?query.view:"inventory";
  const products=componentProducts();
  const initialField=(key:string)=>typeof query[key]==="string"?query[key].trim().slice(0,120):"";
  const match=initialField("q").toLowerCase();
  const category=initialField("category");
  const part=initialField("part");
  const selectedProduct=products.find((item)=>item.id===part);
  const movementFilter=initialField("movement");
  const locationFilter=initialField("location");
  const from=initialField("from"),to=initialField("to");
  const inRange=(date:string)=>(!from||date>=from)&&(!to||date<=to);
  const entryFilter=initialField("entry");
  const movements=view==="inventory"&&category!=="faulty"?[]:componentMovements();
  const options=view==="new"?componentLaptopOptions().filter(item=>allowedLocations.includes(item.location)):[];
  const draft=view==="new"?movements.find((entry)=>entry.id===initialField("draft") && entry.state==="draft"&&entry.owner_id===owner.id&&(!entry.location||allowedLocations.includes(entry.location))):undefined;
  const customerJobs=view==="new"&&hasWorkspacePermission(owner,"Sensitive","Customer Information")?componentCustomerJobs().filter(job=>allowedLocations.includes(job.location)):[];
  const startingJob=customerJobs.find((job)=>job.id===initialField("job"));
  const startingToken=options.find((item)=>item.token===initialField("token"));
  const jobs=view==="new"&&saleTableExists("workspace_service_jobs")?(staffDb().prepare(`
    SELECT id,substr(device_id,7) AS token FROM workspace_service_jobs WHERE kind='Internal Service'
    AND status NOT IN ('Deleted','Service Done') AND device_id LIKE 'token:%'
  `).all() as {id:string;token:string}[]).filter(item=>options.some(option=>option.token.toLowerCase()===item.token.toLowerCase())):[];
  const href=(params:Record<string,string>)=>"/admin/components"+(Object.keys(params).length?"?"+new URLSearchParams(params):"");
  const inventory=products.filter((item)=>(!match||[item.name,item.id,...Object.values(item.specifications)].join(" ").toLowerCase().includes(match))&&
    (!category||(category==="spare"?!["RAM","SSD"].includes(item.category):category==="faulty"?sum(item.faulty)+sum(item.repair)>0:item.category===category)));
  const stats=[
    ["RAM Stock","memory",products.filter((p)=>p.category==="RAM").reduce((sum,p)=>sum+usable(p),0)],
    ["SSD Stock","specs",products.filter((p)=>p.category==="SSD").reduce((sum,p)=>sum+usable(p),0)],
    ["Faulty Components","condition",products.reduce((total,p)=>total+sum(p.faulty),0)],
    ["Reserved Components","box",products.reduce((total,p)=>total+reserved(p),0)],
  ] as const;
  const recordedComponentEvents=view==="history" && !entryFilter ? inventoryEvents([],products,{
    kind:"product",items:part?[part]:products.map((item)=>item.id),detailHistory:true,
  }).filter((event)=>!event.key.startsWith("component-move:")):[];
  const activeMoves=movements.filter((entry)=>entry.state!=="draft" &&
    (!entryFilter||entry.id===entryFilter) && inRange(entry.date) && (!locationFilter||entry.location===locationFilter) &&
    (!part||entry.input.product===part||entry.input.removed===part||entry.entries.some((line)=>line.product===part)) &&
    (!movementFilter||componentActions[entry.input.action]===movementFilter) &&
    (!match||[componentActions[entry.input.action],entry.input.product,entry.input.token,entry.input.job,entry.input.reason,entry.actor].join(" ").toLowerCase().includes(match)));
  const selectedMovement=entryFilter ? activeMoves[0] : undefined;
  const importedEvents=recordedComponentEvents.filter((event)=>inRange(event.date) && (!locationFilter||[event.from,event.to].includes(locationFilter)) && (!movementFilter||event.type===movementFilter) &&
    (!match||[event.item,event.type,event.reference,event.notes,event.actor].join(" ").toLowerCase().includes(match)));
  const history=[...activeMoves.map((entry)=>({date:entry.date,at:entry.recorded_at,entry})),...importedEvents.map((event)=>({date:event.date,at:event.at??0,event}))]
    .sort((a,b)=>b.date.localeCompare(a.date)||b.at-a.at);
  const page=Math.max(1,Math.min(Math.ceil(history.length/25),Number.parseInt(initialField("page"),10)||1));
  const filterValues=[...new Set([...Object.values(componentActions),...recordedComponentEvents.map((event)=>event.type)])].sort();
  return <main className="admin-inventory component-workspace">
    <header className="component-heading">
      <div>
        <p>{view==="inventory"?"Inventory / Components":<Link href={href({})}>Inventory / Components</Link>}</p>
        <h1>{view==="new"?"New Component Movement":view==="history"?"Component Transactions":"Component Management"}</h1>
      </div>
      {view!=="new"&&canStart&&<Link className="admin-primary" href={href({view:"new"})}>+ New Movement</Link>}
    </header>
    {view==="inventory"&&<>
      <dl className="component-metrics">{stats.map(([label,icon,count])=><div key={label}><StoreIcon name={icon}/><dt>{label}</dt><dd>{count}</dd></div>)}</dl>
      <nav className="admin-pagination component-tabs" aria-label="Component inventory filters">
        {filters.map(([key,label])=><Link key={key} href={href({...key&&{category:key},...match&&{q:initialField("q")}})} aria-current={category===key?"page":undefined}>{label}</Link>)}
        <Link href={href({view:"history"})}>Transactions</Link>
      </nav>
      <section className="admin-card">
        <h2>{filters.find(([key])=>key===category)?.[1]??"All Components"}</h2>
        <Form action="/admin/components" className="component-search">
          {category&&<input type="hidden" name="category" value={category}/>}
          <label className="admin-field"><span className="component-visually-hidden">Search components</span><input name="q" defaultValue={initialField("q")} placeholder="Search component, capacity or Product ID…"/></label>
          <button className="admin-primary">Search</button>
        </Form>
        {category==="faulty"?<FaultyInventory products={inventory} movements={movements}/>:<InventoryTable products={inventory}/>}
      </section>
    </>}
    {view==="new"&&<>
      {movements.some((entry)=>entry.state==="draft"&&entry.owner_id===owner.id&&(!entry.location||allowedLocations.includes(entry.location)))&&<details className="component-drafts"><summary>Saved drafts</summary><ul>{movements.filter((entry)=>entry.state==="draft"&&entry.owner_id===owner.id&&(!entry.location||allowedLocations.includes(entry.location))).map((entry)=>
        <li key={entry.id}><Link href={href({view:"new",draft:entry.id})}>{componentActions[entry.input.action]} · {entry.input.product||"Draft"} · {displayDate(entry.date)}</Link></li>)}</ul></details>}
      <ComponentMovementForm canConfirm={canConfirmWorkspaceOperation(owner,"Components")} key={draft?.id??"new"} request={draft?.id??randomUUID()} today={dateToday()} actor={owner.name}
        products={products.map(({id,category,name,specifications})=>({id,category,name,specifications}))}
        laptops={options} jobs={jobs} customerJobs={customerJobs} actions={Object.entries(componentActions)} locations={allowedLocations}
        initial={draft?.input??(startingJob?{action:"add",job:startingJob.id,ownership:"customer",location:startingJob.location}:startingToken?{action:"add",token:startingToken.token,job:jobs.find((job)=>job.id===initialField("job"))?.id}:{product:part,
          action:Object.hasOwn(componentActions,initialField("movement"))?initialField("movement"):undefined,
          location:allowedLocations.includes(initialField("location"))?initialField("location"):undefined})}
        defaultLocation={startingJob?.location||startingToken?.location||allowedLocations.find((site)=>locationLabel(site)===owner.location||site===owner.location)||allowedLocations[0]||""}/>
    </>}
    {view==="history"&&<section className="admin-card">
      {selectedProduct&&<div className="component-profile">
        <div className="component-profile-heading">
          <StoreIcon name={productIcon(selectedProduct)}/>
          <div><small>{selectedProduct.id}</small><h2>{selectedProduct.name}</h2><p>Component Inventory</p></div>
          <dl><dt>Usable Stock</dt><dd>{usable(selectedProduct)}</dd></dl>
        </div>
        <dl className="component-site-balances">{stockLocations([selectedProduct]).map((site)=>
          <div key={site}><dt>{locationLabel(site)}</dt><dd>{siteBalance(selectedProduct,site)}</dd></div>)}</dl>
      </div>}
      <h2>Transaction History</h2>
      <details className="component-history-filters" open={Boolean(match||movementFilter||locationFilter||from||to)||undefined}>
      <summary>Filter transactions</summary>
      <Form action="/admin/components" className="component-search">
        <input type="hidden" name="view" value="history"/>{part&&<input type="hidden" name="part" value={part}/>}
        <label className="admin-field">Search history<input name="q" defaultValue={initialField("q")} placeholder="Component, token, job or employee"/></label>
        <label className="admin-field">Movement<select name="movement" defaultValue={movementFilter}><option value="">All movements</option>
          {filterValues.map((value)=><option key={value}>{value}</option>)}</select></label>
        <label className="admin-field">Location<select name="location" defaultValue={locationFilter}><option value="">All locations</option>
          {componentLocations.map((site)=><option key={site} value={site}>{locationLabel(site)}</option>)}</select></label>
        <label className="admin-field">From<input type="date" name="from" defaultValue={from}/></label>
        <label className="admin-field">To<input type="date" name="to" defaultValue={to}/></label>
        <button className="admin-primary">Apply filters</button>
        {(part||entryFilter||match||movementFilter||locationFilter||from||to)&&<Link href={href({view:"history"})}>Clear filters</Link>}
      </Form>
      </details>
      {selectedMovement && <section className="admin-card">
        <h3>{componentActions[selectedMovement.input.action]}</h3>
        <dl className="admin-token-details">
          <div><dt>Location</dt><dd>{locationLabel(selectedMovement.location)}</dd></div>
          <div><dt>Handled by</dt><dd>{selectedMovement.actor}</dd></div>
          <div><dt>Quantity</dt><dd>{selectedMovement.input.quantity}</dd></div>
          {selectedMovement.input.token&&<div><dt>Laptop token</dt><dd><Link href={inventoryUrl({token:selectedMovement.input.token})}>{selectedMovement.input.token}</Link></dd></div>}
          <div><dt>Reason</dt><dd>{selectedMovement.input.reason}</dd></div>
          {selectedMovement.input.job&&<div><dt>Service record</dt><dd><Link href={`/admin/service?job=${selectedMovement.input.job}&history=1`}>{selectedMovement.input.job}</Link></dd></div>}
        </dl>
        {selectedMovement.state==="posted"&&<>
          <h4>Impact if reversed</h4>
          <ul>
            {selectedMovement.units.map((unit)=><li key={unit.token}>{unit.token} · {unit.field} · {unit.after||"None"} → {unit.before||"None"}</li>)}
            {selectedMovement.entries.map(({product,bucket,delta})=><li key={product+bucket}>{product} · {bucket} · {delta<0?"+":""}{-delta}</li>)}
          </ul>
          <ComponentCorrection id={selectedMovement.id}/>
        </>}
      </section>}
      {history.length?<ol className="component-timeline">{history.slice((page-1)*25,page*25).map((item)=>{
        if ("entry" in item) {
          const {entry}=item;
          const fields=entry.input;
          const label=componentActions[fields.action];
          const name=products.find((product)=>product.id===fields.product)?.name||fields.product;
          return <li key={entry.id}>
            <span className={`component-timeline-marker ${impactTone(entry.entries[0])}`}><StoreIcon name={fields.action==="replace"?"history":"memory"}/></span>
            <div className="component-timeline-content">
              <time dateTime={entry.date}>{historyDate(entry.date)}</time>
              <h3><Link href={href({view:"history",entry:entry.id,...part&&{part}})}>{label}</Link>{entry.state==="reversed"&&" · Reversed"}</h3>
              <p>{[name,fields.token&&`Token ${fields.token}`,locationLabel(entry.location)].filter(Boolean).join(" · ")}</p>
              {entry.units.map((unit)=><p key={unit.token}>{unit.field} · {unit.before||"None"} → {unit.after||"None"}</p>)}
              <p>{[fields.reason,fields.remarks,entry.actor].filter(Boolean).join(" · ")}</p>
              {entry.reversal_reason&&<p>Correction · {entry.reversal_reason} · {entry.reversedBy} · {entry.reversed_at ? displayTimestamp(entry.reversed_at*1000) : ""}</p>}
            </div>
            <div className="component-impact">{entry.entries.map((impact)=><p className={impactTone(impact)} key={impact.product+impact.bucket}>
              {impact.delta>0?"+":""}{impact.delta} <span>{impact.bucket}</span>{entry.entries.length>1&&<small>{products.find((product)=>product.id===impact.product)?.name||impact.product}</small>}
            </p>)}</div>
          </li>;
        }
        const {event}=item;
        const transfer=/transfer/i.test(event.type);
        const inbound=event.type==="Stock IN";
        const tone=transfer?"transfer":inbound?"credit":"";
        return <li key={event.key}>
          <span className={`component-timeline-marker ${tone}`}><StoreIcon name={transfer?"transfer":"box"}/></span>
          <div className="component-timeline-content">
            <time dateTime={event.date}>{historyDate(event.date)}</time>
            <h3>{event.href?<Link href={event.href}>{event.type}</Link>:event.type}</h3>
            <p>{[part?"":products.find((product)=>product.id===event.item)?.name||event.item,[event.from,event.to].filter(Boolean).map(locationLabel).join(" → "),event.historical?"":event.reference].filter(Boolean).join(" · ")}</p>
            {(event.notes||event.actor)&&<p>{[event.notes,event.actor].filter(Boolean).join(" · ")}</p>}
          </div>
          {event.qty!==null&&<div className={`component-impact ${tone}`}>{inbound&&event.qty>0?"+":""}{event.qty} {event.condition||"Units"}</div>}
        </li>;
      })}</ol>:<p>No matching component transactions.</p>}
      {history.length>25&&<nav className="admin-pagination" aria-label="History pages">
        {page>1&&<Link href={href({view:"history",q:initialField("q"),part,movement:movementFilter,location:locationFilter,from,to,entry:entryFilter,page:String(page-1)})}>Previous</Link>}
        <span>Page {page}</span>{history.length>page*25&&<Link href={href({view:"history",q:initialField("q"),part,movement:movementFilter,location:locationFilter,from,to,entry:entryFilter,page:String(page+1)})}>Next</Link>}
      </nav>}
    </section>}
  </main>;
}

type Product=ReturnType<typeof componentProducts>[number];
const reserved=(item:Product)=>sum(item.reserved)+(item.balances.Reserved??0);
const usable=(item:Product)=>sum(item.balances)+sum(item.reserved);
const historyLink=(id:string)=>"/admin/components?"+new URLSearchParams({view:"history",part:id});
const siteBalance=(item:Product,site:string)=>(item.balances[site]??0)+(item.reserved[site]??0);
const productIcon=(item:Product)=>item.category==="RAM"?"memory":item.category==="SSD"?"specs":"box";
const historyDay=new Intl.DateTimeFormat("en-GB",{day:"2-digit",month:"short",year:"numeric",timeZone:"UTC"});
function historyDate(value:string) {
  const timestamp=Date.parse(value);
  return Number.isFinite(timestamp)?historyDay.format(timestamp):displayDate(value);
}

function stockLocations(products:Product[]) {
  const sites=new Set(["Warehouse","Bangalore store","Chennai store"]);
  for(const product of products) {
    for(const site of new Set([...Object.keys(product.balances),...Object.keys(product.reserved)])) {
      if(siteBalance(product,site)!==0)sites.add(site);
    }
  }
  return [...sites];
}

function impactTone(impact?:{bucket:string;delta:number}) {
  if(!impact)return "";
  if(impact.bucket==="faulty")return "fault";
  return impact.delta>0?"credit":"debit";
}

function InventoryTable({products}: {products:Product[]}) {
  if(!products.length)return <p>No matching components.</p>;
  const sites=stockLocations(products);
  return <div className="admin-stock-table component-stock-table"><WorkspaceTable columnFilters compact>
    <thead><tr><th scope="col">Component</th>{sites.map((site)=><th scope="col" key={site}>{site==="Bangalore store"?"Bangalore Store":locationLabel(site)}</th>)}<th scope="col">Total</th></tr></thead>
    <tbody>{products.map((item)=><tr key={item.id}>
      <th scope="row"><Link href={historyLink(item.id)} title={item.id}>{item.name}</Link></th>
      {sites.map((site)=><td key={site}>{siteBalance(item,site)}</td>)}
      <td><strong>{usable(item)}</strong></td>
    </tr>)}</tbody>
  </WorkspaceTable></div>;
}

function FaultyInventory({products,movements}: {products:Product[];movements:ReturnType<typeof componentMovements>}) {
  if(!products.length)return <p>No faulty stock recorded.</p>;
  return <div className="admin-stock-table"><WorkspaceTable columnFilters>
    <thead><tr>{["Product ID","Component","Faulty Qty","Location","Removed From Token","Fault Reason","Date","Actions"].map((label)=><th key={label} scope="col">{label}</th>)}</tr></thead>
    <tbody>{products.flatMap((item)=>[...Object.entries(item.faulty).map(([site,quantity])=>({site,quantity,repair:false})),
      ...Object.entries(item.repair).map(([site,quantity])=>({site,quantity,repair:true}))].flatMap(({site,quantity,repair})=>{
      if(quantity<=0)return [];
      const latest=movements.find((entry)=>entry.state==="posted"&&entry.location===site&&entry.entries.some((part)=>part.product===item.id&&part.bucket==="faulty"&&part.delta>0));
      return <tr key={item.id+":"+site+":"+repair}><td><Link href={historyLink(item.id)}>{item.id}</Link></td><td>{item.name}</td><td><Link href={historyLink(item.id)}>{quantity}</Link>{repair&&<small>In repair</small>}</td>
        <td>{locationLabel(site)}</td><td>{latest?.input.token||"—"}</td><td>{latest?.input.reason||"—"}</td><td>{displayDate(latest?.date)||"—"}</td>
        <td>{componentLocations.includes(site) && <Link href={"/admin/components?"+new URLSearchParams({view:"new",part:item.id,location:site,movement:repair?"receiveRepair":"restore"})}>{repair?"Receive from repair":"Test / restore"}</Link>}</td></tr>;
    }))}</tbody>
  </WorkspaceTable></div>;
}
