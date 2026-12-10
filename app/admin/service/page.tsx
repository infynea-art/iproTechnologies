import { TransactionType } from "@/app/admin/components/transaction-type";
import { StockOperationReceipt } from "@/app/admin/components/stock-operation-receipt";
import { recordedServiceHistory, type RecordedService } from "@/lib/recorded-service-history";
import { workspaceRecordLink } from "@/lib/data-checks";
import { historyPageSize } from "@/lib/history-pagination";
import "../sales/[reference]/sale-workspace.css";
import { operationMessage, WhatsAppShare } from "@/app/admin/components/whatsapp-share";
import { matchesServiceQueue,serviceQueue } from "@/lib/dashboard/data";
import { accountAvailableTo,canUseLocation,canViewWorkspaceService,configuredQC,documentReferences,hasWorkspacePermission,masterOptions,transactionLocationsFor } from "@/lib/workspace-policy.mjs";
import { componentMovements,componentActions } from "@/lib/workspace-components";
import { primaryInventoryBrands } from "../inventory/section-links";
import { WorkspaceTable } from "@/app/admin/workspace-table";
import { operationDate, displayDate, displayTimestamp, displayDatesInText } from "@/lib/date-format";
import { randomUUID } from "node:crypto";
import { Fragment, Suspense } from "react";
import Link from "next/link";
import Form from "next/form";
import { DateInput } from "@/app/components/date-input";
import { notFound, redirect } from "next/navigation";
import { readAdminSession } from "../session";
import { quantityProducts } from "@/lib/quantity-receipts.mjs";
import { salePaymentAccounts } from "@/lib/workspace-sales.mjs";
import { transferLocation } from "@/lib/stock-transfers.mjs";
import { dateToday, internalSpecFields, locationLabel, moneyLabel, operationFields, operationLabels, serviceLocations, serviceTypes, stageFields, type Job, type ServiceEvent } from "@/lib/service-workflow";
import { currentInternalSpecs, deviceHistory, internalServiceMoveRequired, lookupServiceDevices, pendingTransferIssues, pendingServiceIssues, effectiveEvents, listServiceJobs, serviceJob, serviceIssues, serviceDisplayNote, serviceOperations, serviceReturnLocations, serviceTotals } from "@/lib/workspace-service";
import { DeleteServiceForm, PrintService, ReceiveForm, StageForm } from "./service-forms";
import "./service.css";

const route = "/admin/service";

type Query = Record<string,string | string[] | undefined>;
const param = (query: Query, key: string) => typeof query[key] === "string" ? query[key].slice(0,150) : "";
const url = (values: Record<string,string>) => route + "?" + new URLSearchParams(Object.entries(values).filter(([,value]) => value));
const jobUrl = (id:string) => url({job:id});
const pendingJobBrand = (job:Job) => job.device.brand?.trim().toLowerCase() || "";
const pendingJobLocation = (job:Job) => transferLocation(job.intake.location) || job.intake.location || "Unverified location";

export default function ServicePage({ searchParams }: { searchParams:Promise<Query> }) {
  return <Suspense fallback={<main className="admin-inventory">Loading service workspace…</main>}><Content searchParams={searchParams} /></Suspense>;
}

async function Content({ searchParams }: { searchParams:Promise<Query> }) {
  const actor = await readAdminSession();
  if (!actor) redirect("/admin/login");
  if (!canViewWorkspaceService(actor)) notFound();
  const query = await searchParams;
  const id = param(query,"job");
  const canEnter = hasWorkspacePermission(actor,"Service & QC","Create");
  const entry = !id && param(query,"entry") === "1";
  const receiving = !id && param(query,"receive") === "1" && !entry;
  if(!id&&!entry&&!receiving)redirect(url({entry:"1"}));
  const newInternal = canEnter && entry && param(query,"new") === "1";
  const opening = (receiving && canEnter) || newInternal;
  const queryText = param(query,"q") || param(query,"token");
  const initialUnit=newInternal&&param(query,"token")?lookupServiceDevices("Internal Service",param(query,"token"),true)[0]:undefined;
  const initialDevice=initialUnit&&initialUnit.token&&canUseLocation(actor,initialUnit.location) ? {...initialUnit,history:deviceHistory(initialUnit).filter((item)=>canUseLocation(actor,item.location)),
    transferIssue:pendingTransferIssues(initialUnit.token)[0],requiresServiceMove:internalServiceMoveRequired(initialUnit)}:undefined;
  const customerTypes = serviceTypes.slice(1);
  const selectedType = receiving ? customerTypes.find((kind) => kind === param(query,"type")) : undefined;
  const initialType = newInternal ? serviceTypes[0] : selectedType;
  const enabledTypes=masterOptions("Service Types",[...serviceTypes]);
  const categories = (initialType ? [initialType] : customerTypes).filter((kind)=>enabledTypes.includes(kind));
  const allowedLocations=transactionLocationsFor("service",serviceLocations).filter((site)=>canUseLocation(actor,site));
  const history = entry && !newInternal;
  const serviceType = history ? serviceTypes.find((kind) => kind === param(query,"type")) : selectedType;
  const status = param(query,"status");
  const location = param(query,"location");
  const queue = param(query,"queue");
  const operation=queue==="complete"?"complete":queue==="qc"?"qc":undefined;
  const readDate = (key: string) => {
    const value = param(query,key);
    return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : "";
  };
  const from = history ? readDate("from") : "";
  const to = history ? readDate("to") : "";
  const oldest = param(query,"sort") === "oldest";
  const recorded = history || id.startsWith("service-record-") ? recordedServiceHistory() : [];
  const recordedById = new Map(recorded.map(entry=>[entry.job.id,entry]));
  const recordedDetail = recordedById.get(id);
  const jobs = history || receiving || newInternal ? listServiceJobs(queue==="overdue") : [];
  const pendingJobs = initialType ? jobs.filter(job=>job.kind===initialType &&
    canUseLocation(actor,job.intake.location) && matchesServiceQueue(job,"active")) : [];
  const pendingLocations = new Map(allowedLocations.map(site=>[site,0]));
  for (const job of pendingJobs) {
    const site = pendingJobLocation(job);
    pendingLocations.set(site,(pendingLocations.get(site) ?? 0)+1);
  }
  const pendingLocation = pendingLocations.has(location) ? location : "";
  const locationJobs = pendingLocation ? pendingJobs.filter(job=>pendingJobLocation(job)===pendingLocation) : pendingJobs;
  const pendingBrands = new Map<string,{label:string;count:number}>(primaryInventoryBrands.map(brand=>[brand.toLowerCase(),{label:brand,count:0}]));
  for (const job of locationJobs) {
    const brand = pendingJobBrand(job);
    const entry = pendingBrands.get(brand) ?? {label:job.device.brand?.trim() || "Unspecified brand",count:0};
    entry.count++;
    pendingBrands.set(brand,entry);
  }
  const requestedBrand = param(query,"pendingBrand");
  const pendingBrand = requestedBrand && pendingBrands.has(requestedBrand==="unspecified" ? "" : requestedBrand) ? requestedBrand : "";
  const pendingRecords = pendingBrand ? locationJobs.filter(job=>pendingJobBrand(job)===(pendingBrand==="unspecified" ? "" : pendingBrand)) : locationJobs;
  const pendingLast = Math.max(1,Math.ceil(pendingRecords.length/historyPageSize));
  const pendingPage = Math.min(pendingLast,Math.max(1,Number.parseInt(param(query,"pendingPage"),10)||1));
  const pendingHref = (site:string,brand:string,target?:number) => url({
    ...(newInternal ? {entry:"1",new:"1",token:param(query,"token")} : {receive:"1",type:selectedType ?? ""}),
    location:site,pendingBrand:brand,pendingPage:target && target>1 ? String(target) : "",
  })+(target ? "#pending-service-jobs" : "#pending-service");
  if (history) jobs.push(...recorded.map(entry=>entry.job));
  const statuses = [...new Set([...jobs.map((job) => job.status), ...(status ? [status] : [])])].sort();
  const search = queryText.trim().toLowerCase();
  const records = jobs.filter((job) => {
    const date = historyDate(job);
    return canUseLocation(actor,job.intake.location)&&(history || job.kind !== "Internal Service") &&
      (!serviceType || job.kind === serviceType) && (!status || job.status === status) &&
      (!location||transferLocation(job.intake.location)===location)&&matchesServiceQueue(job,queue)&&
      (!from || Boolean(date) && date >= from) && (!to || Boolean(date) && date <= to) &&
      (!search || [recordedById.get(job.id)?.reference,job.id,job.device.key,job.device.token,job.device.serial,job.device.brand,job.device.model,
        job.device.customer,job.partSourceTokens,[job.device.brand,job.device.model].filter(Boolean).join(" ")]
        .some((value) => value?.toLowerCase().includes(search)));
  });
  if (history) records.sort((a,b) => {
    const first = historyDate(a), second = historyDate(b);
    if (!first || !second) return Number(!first) - Number(!second);
    return oldest ? first.localeCompare(second) : second.localeCompare(first);
  });
  const saved = id && !recordedDetail ? serviceJob(id) : null;
  const selectedJob = recordedDetail?.job ?? saved?.job;
  if (id && (!selectedJob || !canUseLocation(actor,selectedJob.intake.location))) notFound();
  const last = Math.max(1,Math.ceil(records.length/historyPageSize));
  const page = Math.min(last,Math.max(1,Number.parseInt(param(query,"page"),10)||1));
  const pageHref = (target:number)=>url({entry:"1",q:queryText,type:serviceType??"",status,location,queue,from,to,
    sort:oldest?"oldest":"latest",page:String(target)});
  if (recordedDetail) return <RecordedServiceDetails entry={recordedDetail} business={actor.business}
    owner={actor.role==="Owner / Super Admin"} tab={param(query,"tab")}/>;
  const editable = actor.role === "Owner / Super Admin";

  return <main className="admin-inventory service-workspace">
    {!id && <header className="service-header service-no-print">
      <h1>{newInternal ? "New Internal Service" : entry ? "Service History" : selectedType || "Customer Service"}</h1>
    </header>}
    {initialType && <section id="pending-service" className="admin-card service-card service-no-print">
      <h2>Pending Service by Location</h2>
      <nav className="service-queue-locations" aria-label="Pending service locations">
        <Link href={pendingHref("","")} aria-current={!pendingLocation?"true":undefined}><span>All locations</span><strong>{pendingJobs.length}</strong></Link>
        {[...pendingLocations].map(([site,count])=><Link key={site} href={pendingHref(site,"")}
          aria-current={pendingLocation===site?"true":undefined}><span>{locationLabel(site)}</span><strong>{count}</strong></Link>)}
      </nav>
      <h2>Pending Service by Brand</h2>
      <nav className="service-queue-locations" aria-label="Pending service brands">
        <Link href={pendingHref(pendingLocation,"")} aria-current={!pendingBrand?"true":undefined}><span>All brands</span><strong>{locationJobs.length}</strong></Link>
        {[...pendingBrands].map(([key,{label,count}])=>{
          const brand = key || "unspecified";
          return <Link key={brand} href={pendingHref(pendingLocation,brand)} aria-current={pendingBrand===brand?"true":undefined}>
            <span>{label}</span><strong>{count}</strong>
          </Link>;
        })}
      </nav>
    </section>}
    {opening&&categories.length>0&&<ReceiveForm key={initialType ?? "customer-service"} id={`SVC-${randomUUID().replaceAll("-","").slice(0,20).toUpperCase()}`} today={dateToday()}
      user={actor.name} location={allowedLocations.includes(transferLocation(actor.location))?transferLocation(actor.location):allowedLocations[0]??""} locations={allowedLocations} categories={categories} initialDevice={initialDevice}
      initialType={initialType} />}
    {initialType && <section id="pending-service-jobs" className="admin-card service-card service-no-print" aria-label="Pending service jobs">
      <h2>Pending Service Jobs</h2>
      {pendingRecords.length>0 ?
        <JobsTable jobs={pendingRecords.slice((pendingPage-1)*historyPageSize,pendingPage*historyPageSize)} pendingQueue editable={false} actor={actor}/> :
        <p className="service-empty">No pending service jobs{pendingLocation ? ` at ${locationLabel(pendingLocation)}` : ""}.</p>}
      {pendingLast>1 && <nav className="admin-pagination" aria-label="Pending service pages">
        {pendingPage>1 && <Link href={pendingHref(pendingLocation,pendingBrand,pendingPage-1)}>Previous</Link>}
        <span>Page {pendingPage} of {pendingLast}</span>
        {pendingPage<pendingLast && <Link href={pendingHref(pendingLocation,pendingBrand,pendingPage+1)}>Next</Link>}
      </nav>}
    </section>}
    {history && <section className="admin-card service-card" aria-label="Service records">
      <Fragment key={JSON.stringify([queryText,serviceType,status,location,queue,from,to,oldest])}>
        <Form className="service-grid service-filter" action={route} scroll={false}>
          <input name="entry" type="hidden" value="1" />
          <label className="admin-field">Search<input name="q" type="search" defaultValue={queryText}
            placeholder="Token, serial, model or customer" maxLength={150}/></label>
          <label className="admin-field">Service type<select name="type" defaultValue={serviceType ?? ""}>
            <option value="">All service types</option>
            {serviceTypes.map((kind) => <option key={kind}>{kind}</option>)}
          </select></label>
          <label className="admin-field">Status<select name="status" defaultValue={status}>
            <option value="">All statuses</option>
            {statuses.map((value) => <option key={value}>{value}</option>)}
          </select></label>
          <label className="admin-field">Location<select name="location" defaultValue={location}>
            <option value="">All permitted locations</option>
            {allowedLocations.map((site)=><option key={site}>{site}</option>)}
          </select></label>
          <label className="admin-field">Queue<select name="queue" defaultValue={queue}>
            <option value="">All queues</option>
            {Object.entries(serviceQueue).map(([key,{label}])=><option value={key} key={key}>{label}</option>)}
          </select></label>
          <DateInput className="admin-field" label="From" name="from" defaultValue={from} />
          <DateInput className="admin-field" label="To" name="to" defaultValue={to} />
          <label className="admin-field">Sort by<select name="sort" defaultValue={oldest ? "oldest" : "latest"}>
            <option value="latest">Latest first</option><option value="oldest">Oldest first</option>
          </select></label>
          <div className="service-actions">
            <button className="admin-primary">Apply filters</button>
            <Link href={url({entry:"1"})} scroll={false}>Clear filters</Link>
          </div>
        </Form>
      </Fragment>
      <JobsTable combinedHistory jobs={records.slice((page-1)*historyPageSize,page*historyPageSize)} editable={editable}
        quickOperation={operation} actor={actor} recorded={recordedById}/>
      {last>1 && <nav className="admin-pagination" aria-label="Service history pages">
        {page>1 && <Link href={pageHref(page-1)}>Previous</Link>}<span>Page {page} of {last}</span>
        {page<last && <Link href={pageHref(page+1)}>Next</Link>}
      </nav>}
    </section>}
    {receiving && <section className="admin-card service-card"><h2>Received service history</h2>
      <JobsTable jobs={records} editable={editable} />
    </section>}
    {saved && <JobDetails saved={saved} actor={actor} correction={param(query,"correct")} editing={param(query,"edit")==="1"}
      deleting={param(query,"delete")==="1"} mode={param(query,"mode")} showHistory={param(query,"history")==="1"} estimateOnly={param(query,"print") === "estimate"} />}
  </main>;
}

function historyDate(job: Job) {
  return operationDate(job.latestService?.date || job.intake.date);
}

function JobsTable({jobs,combinedHistory=false,pendingQueue=false,editable,quickOperation,actor,recorded}: {
  jobs:Job[];combinedHistory?:boolean;pendingQueue?:boolean;editable:boolean;quickOperation?:"complete"|"qc";recorded?:Map<string,RecordedService>;actor?:NonNullable<Awaited<ReturnType<typeof readAdminSession>>>;
}) {
  if (!jobs.length) return <p className="service-empty">{combinedHistory ? "No service records match these filters." : "No service records yet."}</p>;
  const columns = combinedHistory
    ? ["Reference","Date","Service type","Laptop / device","Customer","Work done","Performed by","Status","Actions"]
    : pendingQueue ? ["Reference","Token Number","Laptop / device","Received","Customer","Location","Status","Actions"] : ["Received","Laptop / device","Customer","Status","Actions"];
  const references=documentReferences("service");
  const pendingIssues = pendingQueue ? pendingServiceIssues(jobs) : undefined;
  return <div className="admin-stock-table admin-history-table service-table">
    <WorkspaceTable columnFilters><thead><tr>{columns.map((label) => <th key={label} scope="col">{label}</th>)}</tr></thead>
      <tbody>{jobs.map((job) => {
        const { id, kind, device, intake, status, latestService, workDone } = job;
        const imported=recorded?.get(id);
        const permissions = actor && !imported && (pendingQueue || quickOperation) ? serviceOperations(actor,job) : [];
        const shortcut = pendingQueue ? permissions.includes("complete") ? "complete" : permissions.includes("qc") ? "qc" : permissions.includes("return") ? "return" : undefined
          : quickOperation && permissions.includes(quickOperation) ? quickOperation : undefined;
        const deletable = editable && (!job.intake.stockReceipt || job.status==="Service Done");
        const issues = (pendingIssues?.get(id) ?? []).filter(issue=>serviceDisplayNote(job,issue.problem));
        const remarks = pendingQueue ? serviceDisplayNote(job,intake.remarks).trim() : "";
        const showRemarks = remarks && remarks.toLowerCase()!==status.toLowerCase() &&
          !issues.some(issue=>issue.problem.trim().toLowerCase()===remarks.toLowerCase());
        const received = <td className="history-fit">{displayDate(combinedHistory ? historyDate(job) : operationDate(intake.date)) || "—"}</td>;
        return <tr key={id}>
          {(combinedHistory || pendingQueue) && <td className="history-fit"><Link href={jobUrl(id)}>{imported?.reference || references.get(id) || id}</Link></td>}
          {pendingQueue ? <td className="history-fit">{device.token || "—"}</td> : received}
          {combinedHistory && <td><TransactionType type={kind}/></td>}
          <td>{[device.brand,device.model].filter(Boolean).join(" ") || "Laptop"}{(!pendingQueue || !device.token) && <small>{device.token || device.key}</small>}</td>
          {pendingQueue && received}
          <td>{device.customer || "—"}</td>
          {pendingQueue && <td>{locationLabel(pendingJobLocation(job))}</td>}
          {combinedHistory && <>
            <td className="service-work-cell">{workDone?.join(", ") || "—"}</td>
            <td>{[latestService?.technician || latestService?.completedBy,latestService?.secondPerson].filter(Boolean).join(", ") || "—"}</td>
          </>}
          <td className={pendingQueue?"service-queue-status":undefined}>
            <span className="service-status">{status}</span>{imported?.qc && <small>QC completed</small>}
            {issues.map(issue=><small key={issue.id}>{issue.problem}{issue.outcome==="Partially done" ? " · Partially done" : ""}</small>)}
            {showRemarks && <small>{remarks}</small>}
          </td>
          <td><div className="service-actions"><Link href={jobUrl(id)}>View</Link>
            {shortcut && <Link className={pendingQueue?"service-primary":undefined}
              href={url({job:id,mode:shortcut})+"#update-job"}>{shortcut==="qc"?"Complete QC":shortcut==="return"?"Receive Return":"Service Done"}</Link>}
            {editable && !imported && <>
            <Link href={url({job:id,edit:"1"}) + "#update-job"}>Edit</Link>
            {deletable&&<Link href={url({job:id,delete:"1"}) + "#delete-job"}>Delete</Link>}
          </>}{editable && imported?.editHref && <Link href={workspaceRecordLink(imported.editHref)}>Edit</Link>}</div></td>
        </tr>;
      })}</tbody>
    </WorkspaceTable>
  </div>;
}

function RecordedServiceDetails({entry,business,owner,tab}:{entry:RecordedService;business:string;owner:boolean;tab:string}) {
  const {job,reference,moveHref,qc,source,destination,editHref}=entry;
  const model=job.device.model;
  const date=historyDate(job);
  const fields:[string,string][]=[
    ["Token",job.device.token ?? ""],["Model",model],["Location",job.intake.location],
    ["From",source],["To",destination],["Reported issues",job.intake.problem],
    ["Work done",job.workDone?.join(" · ") ?? ""],["Performed by",job.latestService?.completedBy ?? ""],
    ["Status",job.status],["QC",qc?"Completed":""],
  ];
  return <main className="admin-inventory service-workspace">
    <StockOperationReceipt title="Internal Service" number={reference} date={date} business={business} href={jobUrl(job.id)} tab={tab}
      history={{label:"Service History",href:url({entry:"1"})}} fields={fields}
      items={[{line:1,name:model || "Laptop",description:[job.device.token ?? ""].filter(Boolean),quantity:1,unit_price:null}]}
      actions={<>
        {owner && <Link href={moveHref}>View Service Move</Link>}
        {owner && editHref && <Link href={workspaceRecordLink(editHref)}>Edit</Link>}
        <WhatsAppShare message={operationMessage(`Internal Service · ${reference}`,date,fields)}/>
      </>}>
      <section className="admin-card service-card">
        <h2>Service &amp; QC details</h2>
        <DetailList data={[["Date",displayDate(date)],...fields]}/>
      </section>
    </StockOperationReceipt>
  </main>;
}

function DetailList({ data }: { data:[string,string | undefined][] }) {
  return <dl className="service-details">{data.filter(([,value]) => value).map(([label,value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}

function JobDetails({ saved,actor,correction,editing,deleting,mode,showHistory,estimateOnly }: {
  saved:NonNullable<ReturnType<typeof serviceJob>>; actor:NonNullable<Awaited<ReturnType<typeof readAdminSession>>>; correction:string; editing:boolean; deleting:boolean; mode:string; showHistory:boolean; estimateOnly:boolean;
}) {
  const {job,events,photos} = saved;
  const {id,device,intake} = job;

  const effective = effectiveEvents(events);
  const estimate = effective.findLast((event) => event.action === "inspect");
  const approval = effective.findLast((event) => event.action === "approve");
  const approvedEstimate = approval && estimate && effective.indexOf(approval) > effective.indexOf(estimate);
  const related = deviceHistory(device).filter((item) => item.id !== id && canUseLocation(actor,item.location));
  const completion = effective.findLast((event) => event.action === "complete");
  const totals = serviceTotals(events);
  const customer = job.kind !== "Internal Service";
  const actions = serviceOperations(actor,job).filter((op) => op !== "pay" || (totals.bill && (job.status === "Rejected" ? totals.paid > 0 : totals.balance > 0)));
  const editable = actor.role === "Owner / Super Admin" && job.status !== "Deleted";
  const deletable = editable && (!job.intake.stockReceipt || job.status==="Service Done");
  const editEvent = customer ? effective.find((event) => event.action === "receive") :
    effective.findLast((event) => event.action === "work" || event.action === "complete" || event.action === "receive");
  const target = editable ? editing ? editEvent : effective.find((event) => event.id === correction) : undefined;
  const products = quantityProducts().map((item) => ({ id:item.id,name:item.name,category:item.category,available:item.balances[intake.location] ?? 0 }));
  const accounts = salePaymentAccounts().filter((account)=>accountAvailableTo(account,intake.location,actor)).map(({id,name,method}) => ({id,name,method}));
  const currentSpecs = customer ? {} : currentInternalSpecs(job);
  const specDefaults = Object.fromEntries(internalSpecFields.map(({name}) => [name,currentSpecs[name]]));
  const qcDefaults = Object.fromEntries(internalSpecFields.map(({name}) => [name,completion?.detail[name] || currentSpecs[name]]));
  const issues = customer ? [] : serviceIssues(job,events).filter(issue=>serviceDisplayNote(job,issue.problem));
  const reportedProblem = serviceDisplayNote(job,intake.problem);
  const outsideRemarks = !customer && job.status==="Outside Service" ? serviceDisplayNote(job,intake.remarks) : "";
  const shortcut = (mode==="complete" || mode==="qc" || mode==="return") && actions.includes(mode) ? mode : undefined;
  const visibleActions: typeof actions = shortcut ? [shortcut] : customer ? actions : target ? [] :
    actions.filter((operation) => operation === "qc" || operation === (mode === "complete" ? "complete" : mode === "progress" ? "work" : mode === "return" ? "return" : "") ||
      (showHistory && ["start","wait","send","return"].includes(operation)));
  const model = [device.brand,device.series,device.model].filter(Boolean).join(" ") || "Laptop";
  const linkedComponents = componentMovements().filter((entry)=>entry.state==="posted" && entry.input.job===job.id);
  const canRecordComponent = actor.role==="Owner / Super Admin" && Boolean(customer||job.device.token) &&
    !["Deleted","Service Done","Delivered","Returned Without Repair","Outside Service"].includes(job.status);
  const formProps = { job,issues,today:dateToday(),user:actor.name,products,accounts,balance:totals.balance };

  return <div className={estimateOnly ? "service-estimate-only" : undefined}>
      <div className="sale-workspace service-no-print service-record-menu">
        <header className="sale-workspace-heading"><div>
          <Link className="sale-workspace-breadcrumb" href={url({entry:"1"})}>Service History</Link>
          <h1>{documentReferences("service").get(id) || id}</h1>
          <p className="sale-workspace-customer">{job.kind}</p>
        </div></header>
        <nav className="sale-workspace-toolbar" aria-label="Service actions">
      {job.status!=="Deleted" &&
        <WhatsAppShare message={operationMessage(`${job.kind} · ${documentReferences("service").get(id) || id}`,intake.date,[
          ["Customer name",device.customer],["Contact number",device.phone],["Model",[device.brand,device.series,device.model].filter(Boolean).join(" ")],
          ["Specifications",device.specifications],["Location",intake.location],["Customer location",device.customerLocation],
          ["Token",device.token],["Reported problem",reportedProblem],["Received from",intake.sender],
        ])}/>
      }
        {(customer || showHistory) && <PrintService />}{!customer && !showHistory && <Link href={url({job:id,history:"1"}) + "#service-history"}>View service history</Link>}{editable && <><Link href={url({job:id,edit:"1"}) + "#update-job"}>Edit</Link></>}{deletable&&<Link href={url({job:id,delete:"1"}) + "#delete-job"} data-danger="true">Delete</Link>}{customer && estimate && <Link href={url({job:id,print:"estimate"})}>Print estimate view</Link>}{estimateOnly && <Link href={jobUrl(id)}>Full record</Link>}</nav></div>
    <section className="admin-card service-card service-job-summary">
      <div className="service-heading"><div><h2>{customer ? model : `Token ${device.token || device.key}`}</h2></div><span className="service-status">{job.status}</span></div>
      {!customer && <h3>{model}</h3>}
      {!customer && device.token && actor.role === "Owner / Super Admin" && <Link className="service-no-print"
        href={`/admin/inventory?token=${encodeURIComponent(device.token)}#inventory-history`}>View Token Transaction History</Link>}
      <DetailList data={[
        [device.token ? "Inventory token" : "Device ID",device.token || device.key],[customer ? "Receiving specifications" : "Original specifications",device.specifications],
        [customer ? "Receiving condition" : "Original condition",device.condition],
        ...(customer ? [["Received",`${displayDate(operationDate(intake.date))} · ${locationLabel(intake.location)}`],["Received by",intake.receiver],["Received from / sent through",intake.sender],["Assigned technician",intake.technician]] as [string,string][] : []),
        ["Customer",device.customer],["Contact",device.phone],["Customer location",device.customerLocation],["Purchase",displayDatesInText(device.purchase)],["Warranty",displayDatesInText(device.warranty) || (customer ? "Not recorded" : "")],
        ...(!customer ? ["Condition","RAM","SSD","Display","Keyboard"].map((part): [string,string] => [`Current ${part}`,currentSpecs[part]]) : []),
        ...(customer ? [["Reported problem",intake.problem],["Accessories received",intake.accessories],["Physical damage",intake.damage],["Remarks",effective[0]?.detail.remarks]] as [string,string][] : []),
        ...(!customer ? [["Serial number",device.serial],["Current location",locationLabel(intake.location)]] as [string,string][] : []),
      ]} />
      {!customer && <div className="service-problem-action">
        {(reportedProblem || outsideRemarks) && <div><strong>{reportedProblem ? "Reported problem" : "Service remarks"}</strong><p>{reportedProblem || outsideRemarks}</p></div>}
        <div className="service-actions service-no-print">
          {actions.includes("complete") && <Link href={url({job:id,mode:"complete"}) + "#update-job"} className="service-primary">Service Done</Link>}
          {actions.includes("work") && <Link href={url({job:id,mode:"progress"}) + "#update-job"}>Record progress</Link>}
          {actions.includes("return") && <Link href={url({job:id,mode:"return"}) + "#update-job"}>Receive from outside service</Link>}
        </div>
      </div>}
      {!!related.length && <div className="service-actions service-no-print"><span>Previous jobs</span>{related.map((item) =>
        item.imported ? <span className="service-status" key={item.id}>{[displayDate(item.date),item.status,"Imported"].filter(Boolean).join(" · ")}</span>
          : <Link key={item.id} href={jobUrl(item.id)}>{displayDate(item.date)} · {item.status}</Link>)}</div>}
      {!!photos.length && <div className="service-actions service-no-print">{photos.map((photo) => <a key={photo.id} target="_blank" rel="noreferrer" href={`${route}/photos?id=${photo.id}`}>{photo.name}</a>)}</div>}

    </section>
    {(linkedComponents.length>0 || canRecordComponent) &&
      <section className="admin-card service-card service-no-print">
        <h2>Component Movements</h2>
        {canRecordComponent && <Link href={"/admin/components?"+new URLSearchParams({view:"new",token:job.device.token??"",job:job.id})}>Record component movement</Link>}
        {(device.currentRAM!==undefined||device.currentSSD!==undefined) && <DetailList data={[
          ["Current RAM",device.currentRAM===undefined?"":device.currentRAM||"None"],
          ["Current SSD",device.currentSSD===undefined?"":device.currentSSD||"None"],
        ]}/>}
        {linkedComponents.length>0&&<ul>{linkedComponents.map((entry)=><li key={entry.id}>
          <Link href={`/admin/components?view=history&entry=${entry.id}`}>{displayDate(entry.date)} · {componentActions[entry.input.action]} · {entry.input.product}</Link>
        </li>)}</ul>}
      </section>}
    {deletable && deleting && <section id="delete-job" className="admin-card service-card service-no-print"><h2>Delete service record</h2><DeleteServiceForm job={job} /></section>}
    {!customer && (showHistory || job.intake.stockReceipt || (issues.length > 1 && !visibleActions.length)) && !!issues.length && <section className="admin-card service-card"><h2>Current issues</h2>
      <ul className="service-issues">{issues.map(({id,problem,outcome,notes,workedBy}) => <li key={id}>
        <strong>{problem}</strong><span>{outcome}{workedBy && ` · ${workedBy}`}{notes && ` · ${notes}`}</span>
      </li>)}</ul>
    </section>}
    {estimate && (customer || showHistory) && <section className="admin-card service-card service-estimate">
      <h2>{customer ? "Service estimate" : "Inspection & diagnosis"}</h2>
      <DetailList data={[["Inspected on",displayDate(estimate.detail.date)],["Inspected by",estimate.detail.inspector],["Estimated charges",moneyLabel(Number(estimate.detail.charge || 0)*100)],["Expected completion",displayDate(estimate.detail.expected)],
        ["Approval",approval && approvedEstimate ? approval.detail.decision : customer ? "Awaiting approval" : ""],
        ["Approved amount",approval && approvedEstimate ? moneyLabel(Number(approval.detail.amount || 0)*100) : ""],
        ["Approved scope",approval && approvedEstimate ? approval.detail.scope : ""]
      ]} />
      <IssueList event={estimate} />
    </section>}
    {customer && totals.bill && <section className="admin-card service-card service-full-record">
      <h2>Billing & payments</h2><DetailList data={[
        ...(["parts","labour","discount","coverage"] as const).map((key): [string,string] => [operationFields.bill.find((field) => field.name === key)!.label,moneyLabel(Number(totals.bill?.detail[key] || 0)*100)]),
        ["Final service amount",moneyLabel(totals.total)],["Advance / payments received",moneyLabel(totals.paid)],["Balance",moneyLabel(totals.balance)],["Payment status",totals.balance > 0 ? "Balance due" : totals.total ? "Paid" : "No amount due"],
      ]} />
    </section>}
    {!customer && showHistory && totals.cost > 0 && <section className="admin-card service-card service-full-record"><h2>Internal service cost</h2><strong>{moneyLabel(totals.cost)}</strong></section>}
    {completion && (customer || showHistory) && <section className="admin-card service-card service-full-record"><h2>Completion & QC</h2>
      <DetailList data={[...[...stageFields("complete",customer),...(!customer ? internalSpecFields : [])].map(({name,label,kind}): [string,string] => [label,kind === "date" ? displayDate(completion.detail[name]) : completion.detail[name]]),["QC",effective.findLast((event) => event.action === "qc")?.detail.result]]} />
      <ul>{effective.flatMap((event) => event.components ?? []).map((part,index) => <li key={index}>{part.action} · {part.quantity} × {part.name || part.product}</li>)}</ul>
    </section>}
    {!estimateOnly && (visibleActions.length > 0 || target) && <section id="update-job" className="admin-card service-card service-no-print">
      <h2>Update job</h2>
      {target && <StageForm key={`correct:${job.version}:${target.id}`} {...formProps} operation="correct" target={target} request={randomUUID()} />}
      {visibleActions.map((operation) => <StageForm key={`${job.version}:${operation}`} {...formProps} operation={operation} initiallyOpen={shortcut===operation} returnLocations={operation==="return" && !customer && transferLocation(intake.location)==="Other" ? serviceReturnLocations(actor) : undefined} estimate={estimate} approval={approval}
        masterChoices={{technician:masterOptions("Technicians"),provider:masterOptions("External Service Providers")}} qcChecks={operation==="qc"?configuredQC("Laptop"):undefined} defaults={operation === "bill" ? totals.bill?.detail : !customer && (operation === "qc" || operation === "complete") ? operation === "qc" ? qcDefaults : specDefaults : undefined} request={randomUUID()} />)}
    </section>}
    {(customer || showHistory) && <section id="service-history" className="admin-card service-card service-full-record">
      <h2>Service, custody &amp; transaction history</h2>
      <ol className="service-history">{[...events].reverse().map((event) => <li key={event.id}>
        <div className="service-heading"><div><strong>{event.action === "receive" ? customer ? "Laptop received" : "Service job opened" : event.action === "correct" ? "Authorized correction" : event.action === "delete" ? "Record deleted" : operationLabels[event.action]}</strong>
          <p className="service-subtle">{[displayTimestamp(event.at),event.actor,serviceDisplayNote(job,event.status)].filter(Boolean).join(" · ")}</p></div>
          {editable && event.action !== "correct" && event.action !== "delete" && <Link className="service-no-print" href={url({job:id,correct:event.id}) + "#update-job"}>Correct</Link>}</div>
        <DetailList data={Object.entries(event.detail).filter(([key]) => customer || event.action !== "receive" || key === "problem" || key === "remarks").map(([key,value]) => [
          event.action in operationFields ? stageFields(event.action as keyof typeof operationFields,customer).find((field) => field.name === key)?.label ?? key : key.replace(/([A-Z])/g," $1"),
          key === "location" ? locationLabel(value) : ["date","expected"].includes(key) ? displayDate(value) : serviceDisplayNote(job,value),
        ])} />
        {event.changes && <DetailList data={Object.entries(event.changes).map(([key,value]) => [key,["date","expected"].includes(key) ? displayDate(value) : value])} />}
        {event.target && <small>Corrects {displayTimestamp(events.find((entry) => entry.id === event.target)?.at ?? event.at)}</small>}
        <IssueList event={event} />
        {!!event.issueUpdates?.length && <ul>{event.issueUpdates.filter(issue=>serviceDisplayNote(job,issue.problem)).map(({id,problem,outcome,notes,workedBy}) => <li key={id}>{problem} · {outcome}{workedBy && ` · ${workedBy}`}{notes && ` · ${notes}`}</li>)}</ul>}
        {!!event.laptopParts?.length && <ul>{event.laptopParts.map((part,index) => <li key={index}>
          <strong>{part.part} · {part.action}</strong> · {part.before || "Unrecorded"} → {part.after}
          {part.scrap && <> · Scrap laptop{part.sourceReference && ` · ${part.sourceReference}`}</>}
          {part.donorToken && <> · <Link href={part.donorJob ? jobUrl(part.donorJob) : `/admin/inventory?token=${encodeURIComponent(part.donorToken)}`}>Token {part.donorToken}{part.donorModel && ` · ${part.donorModel}`}</Link> · {part.donorBefore || "Unrecorded"} → {part.donorAfter}</>}
        </li>)}</ul>}
        {(event.components || event.payments) && <ul>
          {event.components?.map((part,index) => <li key={`part-${index}`}>{part.action} · {part.quantity} × {part.name || part.product}{part.notes && ` · ${part.notes}`}</li>)}
          {event.payments?.map((payment,index) => <li key={`payment-${index}`}>{payment.name} · {moneyLabel(payment.amount)}{payment.reference && ` · ${payment.reference}`}</li>)}
        </ul>}
      </li>)}</ol>
    </section>}
  </div>;
}

function IssueList({event}: {event:ServiceEvent}) {
  if (!event.issues?.length) return null;
  return <ul className="service-issues">{event.issues.map((issue,index) => <li key={index}>
    <strong>{issue.problem}</strong>{issue.repair && <span>Recommended repair · {issue.repair}</span>}{issue.parts && <span>Parts required · {issue.parts}</span>}
  </li>)}</ul>;
}
